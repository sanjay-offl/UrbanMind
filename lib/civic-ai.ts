/**
 * Civic classification service.
 *
 * Tries Google AI first (Gemini, schema-constrained JSON). If no key is
 * configured, or the model call fails, it falls back to the deterministic
 * rules engine and — critically — reports which path produced the result.
 *
 * The returned envelope always contains:
 *   provider: 'google' | 'fallback'
 *   model:    the actual model used, or 'deterministic-rules'
 *   degraded: true when the AI path was attempted but did not succeed
 *
 * Nothing here ever invents a result: on failure the caller still gets a
 * genuine rules-engine analysis, clearly labelled.
 */

// Server-only module: imported exclusively by Next.js route handlers, which
// never reach the browser bundle. The `server-only` guard package is
// intentionally not added as a dependency.

import {
  districtsOfState,
  districtByDistrictName,
  states,
} from './civic-data';
import {
  CLASSIFICATION_SCHEMA,
  SYSTEM_PROMPT,
  buildClassificationPrompt,
  classifyComplaintDeterministic,
  type Classification,
} from './deterministic';
import { redactIndianPII } from './redaction';
import { GeminiError, aiProviderInfo, generateJson, isConfigured } from './gemini';

export interface ClassificationEnvelope {
  classification: Classification;
  provider: 'google' | 'fallback';
  model: string;
  degraded: boolean;
  /** user-facing note, e.g. why the fallback was used */
  note: string | null;
  latency_ms: number;
  analyzed_text: string;
}

const VALID_SECTORS = new Set([
  'water',
  'roads',
  'sanitation',
  'electricity',
  'health',
  'education',
  'public_safety',
  'agriculture',
  'environment',
  'transport',
]);

/**
 * Never trust model output blindly. Coerce every field into the expected type
 * and range, and fall back to the rules engine for anything unusable.
 */
function validate(raw: unknown, sourceText: string, locationHint?: string | null): Classification {
  const base = classifyComplaintDeterministic({ text: sourceText, locationHint });
  if (!raw || typeof raw !== 'object') return base;

  const o = raw as Record<string, unknown>;
  const str = (v: unknown, fallback: string) => (typeof v === 'string' && v.trim() ? v.trim() : fallback);
  const num = (v: unknown, min: number, max: number, fallback: number) => {
    const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  };

  const sectorRaw = str(o.sector, base.sector);
  const sector = VALID_SECTORS.has(sectorRaw) ? (sectorRaw as Classification['sector']) : base.sector;

  // If the model named a sector we recognise, trust its category/severity.
  // Otherwise the whole rules-engine record stands.
  if (!VALID_SECTORS.has(sectorRaw)) return base;

  const district = str(o.district, base.district ?? '');
  const state = str(o.state, base.state ?? '');

  return {
    category: str(o.category, base.category),
    subCategory: str(o.subCategory, base.subCategory),
    sector,
    language: str(o.language, base.language),
    language_name: base.language_name,
    translation: str(o.translation, base.translation),
    severity: Math.round(num(o.severity, 1, 10, base.severity)),
    urgency: Math.round(num(o.urgency, 1, 5, base.urgency)),
    sentiment: ['negative', 'neutral', 'positive'].includes(str(o.sentiment, ''))
      ? str(o.sentiment, base.sentiment)
      : base.sentiment,
    affected_group: str(o.affected_group, base.affected_group),
    location: str(o.location, base.location),
    state: state || null,
    district: district || null,
    recommended_action: str(o.recommended_action, base.recommended_action),
    reasoning: str(o.reasoning, base.reasoning),
    confidence: num(o.confidence, 0, 1, base.confidence),
    redacted: base.redacted,
  };
}

export function isValidClassificationPayload(raw: unknown): raw is Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const value = raw as Record<string, unknown>;
  const sectors = [
    'water', 'roads', 'sanitation', 'electricity', 'health',
    'education', 'public_safety', 'agriculture', 'environment', 'transport',
  ];
  const categories = [
    'Water Supply', 'Road Infrastructure', 'Sanitation & Waste', 'Electricity',
    'Health & Medical', 'Education', 'Public Safety',
    'Agriculture & Rural Livelihoods', 'Environment & Ecology', 'Public Transport',
  ];
  return (
    typeof value.category === 'string' &&
    categories.includes(value.category) &&
    typeof value.subCategory === 'string' &&
    typeof value.sector === 'string' &&
    sectors.includes(value.sector) &&
    typeof value.language === 'string' &&
    typeof value.translation === 'string' &&
    typeof value.severity === 'number' &&
    Number.isInteger(value.severity) &&
    value.severity >= 1 &&
    value.severity <= 10 &&
    typeof value.urgency === 'number' &&
    Number.isInteger(value.urgency) &&
    value.urgency >= 1 &&
    value.urgency <= 5 &&
    typeof value.sentiment === 'string' &&
    ['negative', 'neutral', 'positive'].includes(value.sentiment) &&
    typeof value.affected_group === 'string' &&
    typeof value.location === 'string' &&
    typeof value.state === 'string' &&
    typeof value.district === 'string' &&
    typeof value.recommended_action === 'string' &&
    typeof value.reasoning === 'string' &&
    typeof value.confidence === 'number' &&
    Number.isFinite(value.confidence) &&
    value.confidence >= 0 &&
    value.confidence <= 1
  );
}

export async function classifyComplaint(input: {
  text: string;
  locationHint?: string | null;
}): Promise<ClassificationEnvelope> {
  const started = Date.now();
  const redaction = redactIndianPII(input.text.trim());
  const text = redaction.text;
  const locationHint = input.locationHint
    ? redactIndianPII(input.locationHint).text
    : null;
  const withRedaction = (classification: Classification) => ({
    ...classification,
    redacted: redaction.redacted || classification.redacted,
  });

  if (!isConfigured()) {
    return {
      classification: withRedaction(classifyComplaintDeterministic({ text, locationHint })),
      provider: 'fallback',
      model: 'deterministic-rules',
      degraded: false,
      note: aiProviderInfo().note,
      latency_ms: Date.now() - started,
      analyzed_text: text,
    };
  }

  try {
    let data: unknown;
    let model = '';
    let valid = false;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const result = await generateJson<unknown>({
          systemInstruction: SYSTEM_PROMPT,
          prompt: buildClassificationPrompt({ text, locationHint }),
          schema: CLASSIFICATION_SCHEMA,
          temperature: 0.15,
          maxOutputTokens: 900,
        });
        data = result.data;
        model = result.model;
        valid = isValidClassificationPayload(data);
        if (valid) break;
      } catch (error) {
        if (!(error instanceof SyntaxError) || attempt === 1) throw error;
      }
    }
    if (!valid) throw new Error('Gemini returned a classification that did not match the required schema.');

    const classification = withRedaction(validate(data, text, locationHint));
    return {
      classification,
      provider: 'google',
      model,
      degraded: false,
      note: null,
      latency_ms: Date.now() - started,
      analyzed_text: text,
    };
  } catch (err) {
    const reason =
      err instanceof GeminiError
        ? err.message
        : err instanceof Error
          ? err.message
          : 'Unknown error';
    return {
      classification: withRedaction(classifyComplaintDeterministic({ text, locationHint })),
      provider: 'fallback',
      model: 'deterministic-rules',
      degraded: true,
      note: `Gemini analysis unavailable (${reason.slice(0, 160)}). Showing the deterministic rules-engine analysis instead.`,
      latency_ms: Date.now() - started,
      analyzed_text: text,
    };
  }
}

/** A Gemini-free translation + language detection pass for the UI. */
export async function translateAndDetect(input: {
  text: string;
  target?: string;
}): Promise<{ language: string; translation: string; provider: 'google' | 'fallback'; model: string }> {
  const redaction = redactIndianPII(input.text);
  const text = redaction.text;
  const deterministic = classifyComplaintDeterministic({ text });

  if (!isConfigured()) {
    return {
      language: deterministic.language,
      translation: deterministic.translation,
      provider: 'fallback',
      model: 'deterministic-rules',
    };
  }

  try {
    const { data, model } = await generateJson<{ language: string; translation: string }>({
      systemInstruction:
        'You are a translator for Indian government civic services. Detect the input language and translate it faithfully into English. Preserve place names, numbers and units exactly. Do not summarise.',
      prompt: `Translate to ${input.target ?? 'English'}:\n"""\n${text}\n"""`,
      schema: {
        type: 'object',
        properties: {
          language: { type: 'string' },
          translation: { type: 'string' },
        },
        required: ['language', 'translation'],
      },
      temperature: 0,
      maxOutputTokens: 700,
    });
    return {
      language: typeof data.language === 'string' ? data.language : deterministic.language,
      translation:
        typeof data.translation === 'string' ? data.translation : deterministic.translation,
      provider: 'google',
      model,
    };
  } catch {
    return {
      language: deterministic.language,
      translation: deterministic.translation,
      provider: 'fallback',
      model: 'deterministic-rules',
    };
  }
}

/** Ground the geographic hint for a request: nearest known unit to a free-text place. */
export function resolveLocationHint(hint: string | null | undefined): {
  state: string | null;
  district: string | null;
} {
  if (!hint) return { state: null, district: null };
  const d = districtByDistrictName(hint);
  if (d) return { state: d.state, district: d.name };
  const s = states().find((st) => st.name.toLowerCase() === hint.trim().toLowerCase());
  if (s) return { state: s.name, district: null };
  return { state: null, district: null };
}

export { districtsOfState };
