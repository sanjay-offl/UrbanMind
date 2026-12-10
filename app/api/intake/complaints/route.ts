import { clampText, handle, requirePermission, type ApiResult } from '@/lib/api-helpers';
import { classifyComplaint } from '@/lib/civic-ai';
import { checkRateLimit } from '@/lib/rate-limit';
import { redactIndianPII } from '@/lib/redaction';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const MAX_COMPLAINT_LENGTH = 2000;

/**
 * POST /api/intake/complaints — text intake.
 *
 * Accepts JSON `{ text, locationHint }` or a multipart form with `text`.
 * Returns the structured civic record plus an explicit `provider` so the UI can
 * say whether Gemini or the rules engine produced it.
 */
export async function POST(request: Request): Promise<Response> {
  const guard = requirePermission(request, 'submit_complaint');
  if ('error' in guard) return handle(() => guard.error as ApiResult<never>);
  if (!checkRateLimit(request, 'complaint-classification', 10, 60_000)) {
    return handle((): ApiResult<never> => ({
      ok: false,
      error: 'Complaint analysis limit reached. Wait a minute and try again.',
      code: 'rate_limited',
    }));
  }
  if (Number(request.headers.get('content-length') ?? 0) > 4 * 1024 * 1024) {
    return handle((): ApiResult<never> => ({
      ok: false,
      error: 'Request body exceeds the 4 MB limit.',
      code: 'payload_too_large',
    }));
  }

  const contentType = request.headers.get('content-type') ?? '';
  let text = '';
  let locationHint: string | null = null;

  try {
    if (contentType.includes('multipart/form-data')) {
      const form = await request.formData();
      const rawText = form.get('text');
      if (typeof rawText === 'string' && rawText.length > MAX_COMPLAINT_LENGTH) {
        return handle((): ApiResult<never> => ({
          ok: false,
          error: `Complaint text must be ${MAX_COMPLAINT_LENGTH} characters or fewer.`,
          code: 'bad_request',
        }));
      }
      text = clampText(rawText, MAX_COMPLAINT_LENGTH);
      const locationText = clampText(form.get('locationHint') || form.get('location'), 120);
      locationHint = locationText ? redactIndianPII(locationText).text : null;
    } else {
      const body = (await request.json()) as { text?: unknown; locationHint?: unknown; location?: unknown };
      if (typeof body.text === 'string' && body.text.length > MAX_COMPLAINT_LENGTH) {
        return handle((): ApiResult<never> => ({
          ok: false,
          error: `Complaint text must be ${MAX_COMPLAINT_LENGTH} characters or fewer.`,
          code: 'bad_request',
        }));
      }
      text = clampText(body.text, MAX_COMPLAINT_LENGTH);
      const locationText = clampText(body.locationHint ?? body.location, 120);
      locationHint = locationText ? redactIndianPII(locationText).text : null;
    }
  } catch {
    return handle((): ApiResult<never> => ({
      ok: false,
      error: 'Could not read the request body',
      code: 'bad_request',
    }));
  }

  if (text.length < 8) {
    return handle((): ApiResult<never> => ({
      ok: false,
      error: 'Please describe the problem in at least 8 characters.',
      code: 'bad_request',
    }));
  }

  return handle(async (): Promise<ApiResult<unknown>> => {
    const envelope = await classifyComplaint({ text, locationHint });
    return {
      ok: true,
      data: {
        ...envelope,
        input: { text: envelope.analyzed_text, text_analyzed: 'redacted', location_hint: locationHint },
      },
    };
  });
}
