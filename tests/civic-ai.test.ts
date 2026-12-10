import { classifyComplaintDeterministic } from '../lib/deterministic';

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(`Assertion failed: ${message}`);
}

export async function runCivicAiTests() {
  console.log('Running Civic AI Privacy and Schema Tests...');

  const previousKey = process.env.GEMINI_API_KEY;
  const previousModel = process.env.GEMINI_MODEL;
  const originalFetch = globalThis.fetch;
  process.env.GEMINI_API_KEY = 'unit-test-google-ai-key-not-a-secret';
  process.env.GEMINI_MODEL = 'unit-test-model';

  try {
    const { classifyComplaint, isValidClassificationPayload } = await import('../lib/civic-ai');
    const fallback = classifyComplaintDeterministic({
      text: 'Garbage and waste are blocking the municipal drainage and sanitation channel.',
    });
    assert(fallback.sector === 'sanitation', 'Rules-based fallback should classify a sanitation complaint');
    assert(fallback.severity >= 1 && fallback.severity <= 10, 'Fallback severity should be within its supported range');
    assert(fallback.urgency >= 1 && fallback.urgency <= 5, 'Fallback urgency should be within its supported range');

    const validResponse = {
      category: 'Water Supply',
      subCategory: 'Pipe leakage',
      sector: 'water',
      language: 'en',
      translation: 'Water pipe leakage in Chennai.',
      severity: 7,
      urgency: 4,
      sentiment: 'negative',
      affected_group: 'Residents',
      location: 'Chennai',
      state: 'Tamil Nadu',
      district: 'Chennai',
      recommended_action: 'Inspect and repair the leaking pipe.',
      reasoning: 'The report describes an ongoing water leak.',
      confidence: 0.9,
    };
    assert(isValidClassificationPayload(validResponse), 'A valid schema payload should pass validation');
    assert(!isValidClassificationPayload({ ...validResponse, severity: 100 }), 'Out-of-range severity must fail validation');

    const prompts: string[] = [];
    let responseIndex = 0;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const requestBody = JSON.parse(String(init?.body)) as {
        contents: { parts: { text: string }[] }[];
      };
      prompts.push(requestBody.contents[0].parts[0].text);
      const output = responseIndex++ === 0
        ? { ...validResponse, sector: 'not-a-sector' }
        : validResponse;
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify(output) }] } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const raw = 'Email sam@example.com or call 9876543210 about a water pipe leak in Chennai.';
    const result = await classifyComplaint({
      text: raw,
      locationHint: 'Contact sam@example.com at 9876543210',
    });
    assert(prompts.length === 2, 'Invalid structured output should be retried once');
    assert(prompts.every((prompt) => !prompt.includes('sam@example.com')), 'Email must never reach Gemini');
    assert(prompts.every((prompt) => !prompt.includes('9876543210')), 'Phone number must never reach Gemini');
    assert(prompts.every((prompt) => !prompt.includes('Contact sam')), 'Untrusted location hints must be redacted before Gemini');
    assert(prompts.every((prompt) => prompt.includes('[EMAIL REDACTED]')), 'Gemini should receive the redacted email marker');
    assert(prompts.every((prompt) => prompt.includes('[PHONE REDACTED]')), 'Gemini should receive the redacted phone marker');
    assert(result.provider === 'google', 'Valid schema response should be labeled Google');
    assert(result.classification.redacted, 'Classification should record that PII was redacted');
    assert(!result.analyzed_text.includes('sam@example.com'), 'Response should expose only the analyzed text');
  } finally {
    globalThis.fetch = originalFetch;
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
    if (previousModel === undefined) delete process.env.GEMINI_MODEL;
    else process.env.GEMINI_MODEL = previousModel;
  }

  console.log('✓ PII redaction, schema validation and one-time retry verified.');
}
