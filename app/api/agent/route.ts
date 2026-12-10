import { answerAssistantQuestion, type AssistantTurn } from '@/lib/assistant';
import { geoFilterFromParams, handle, requirePermission, type ApiResult } from '@/lib/api-helpers';
import { generate, isConfigured } from '@/lib/gemini';
import { checkRateLimit } from '@/lib/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SYSTEM = `You are the UrbanMind civic assistant, used by Indian
government officers. Answer using ONLY the supplied deterministic context.
Every factual claim must be traceable to that context. Never invent a district,
ward, scheme, budget or statistic. If the context does not answer the question,
say what is missing. Answer in clear English, under 180 words unless asked for
detail, and use short markdown bullets when useful.`;

const MAX_MESSAGE_LENGTH = 2000;

/** POST /api/agent — answers grounded in deterministic civic aggregates. */
export async function POST(request: Request): Promise<Response> {
  const guard = requirePermission(request, 'use_agent');
  if ('error' in guard) return handle(() => guard.error as ApiResult<never>);
  if (!checkRateLimit(request, 'assistant', 30, 60_000)) {
    return handle((): ApiResult<never> => ({
      ok: false,
      error: 'Assistant request limit reached. Wait a minute and try again.',
      code: 'rate_limited',
    }));
  }

  let body: {
    message?: unknown;
    history?: unknown;
    level?: unknown;
    state?: unknown;
    district?: unknown;
    city?: unknown;
    ward?: unknown;
  };
  try {
    const contentLength = Number(request.headers.get('content-length') ?? 0);
    if (contentLength > 64 * 1024) {
      return handle((): ApiResult<never> => ({
        ok: false,
        error: 'Request body exceeds the 64 KB limit.',
        code: 'payload_too_large',
      }));
    }
    body = (await request.json()) as typeof body;
  } catch {
    return handle((): ApiResult<never> => ({
      ok: false,
      error: 'Expected a JSON body with a message',
      code: 'bad_request',
    }));
  }

  const message = typeof body.message === 'string' ? body.message.trim() : '';
  if (!message) {
    return handle((): ApiResult<never> => ({
      ok: false,
      error: 'message is required',
      code: 'bad_request',
    }));
  }
  if (message.length > MAX_MESSAGE_LENGTH) {
    return handle((): ApiResult<never> => ({
      ok: false,
      error: `message must be ${MAX_MESSAGE_LENGTH} characters or fewer`,
      code: 'bad_request',
    }));
  }

  const history: AssistantTurn[] = Array.isArray(body.history)
    ? body.history
        .filter(
          (turn): turn is AssistantTurn =>
            !!turn &&
            typeof turn === 'object' &&
            typeof (turn as AssistantTurn).content === 'string' &&
            ((turn as AssistantTurn).role === 'user' || (turn as AssistantTurn).role === 'assistant')
        )
        .slice(-6)
        .map((turn) => ({ ...turn, content: turn.content.slice(0, MAX_MESSAGE_LENGTH) }))
    : [];

  const geoParams = new URLSearchParams();
  for (const key of ['level', 'state', 'district', 'city', 'ward'] as const) {
    const value = body[key];
    if (typeof value === 'string') geoParams.set(key, value);
  }
  const geo = geoFilterFromParams(geoParams);

  return handle(async (): Promise<ApiResult<unknown>> => {
    const answer = await answerAssistantQuestion({
      message,
      history,
      geo,
      generate: isConfigured()
        ? async ({ message: question, history: turns, context }) => {
            const conversation = turns
              .map((turn) => `${turn.role === 'user' ? 'Officer' : 'Assistant'}: ${turn.content}`)
              .join('\n');
            const result = await generate({
              systemInstruction: SYSTEM,
              prompt: `${conversation ? `${conversation}\n` : ''}Officer: ${question}\n\nContext block (deterministic aggregates):\n${context}\n\nAnswer the officer using only this context.`,
              temperature: 0.3,
              maxOutputTokens: 800,
            });
            return { text: result.text, model: result.model };
          }
        : undefined,
    });

    return {
      ok: true,
      data: {
        ...answer,
        history: [...history, { role: 'user', content: message }, { role: 'assistant', content: answer.reply }],
      },
    };
  });
}
