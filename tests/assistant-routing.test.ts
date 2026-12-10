import { answerAssistantQuestion } from '../lib/assistant';
import type { GeoFilter } from '../lib/analytics';

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(`Assertion failed: ${message}`);
}

export async function runAssistantRoutingTests() {
  console.log('Running Assistant Routing Tests...');
  let generationCalls = 0;
  const generate = async ({ context }: { context: string }) => {
    generationCalls += 1;
    assert(context.includes('"scope": "Tamil Nadu"'), 'Generated context must match the selected geography');
    assert(!context.includes('"requests": ['), 'Gemini context must contain aggregates, not raw request rows');
    return { text: 'Grounded generated summary', model: 'unit-test-model' };
  };
  const tamilNadu: GeoFilter = { level: 'state', state: 'Tamil Nadu' };

  const direct = await answerAssistantQuestion({
    message: 'How many requests are in this scope?',
    history: [],
    geo: tamilNadu,
    generate,
  });
  assert(direct.provider === 'rules-based', 'Direct aggregate questions must use rules-based answers');
  assert(direct.scope === 'Tamil Nadu', 'Direct answer must report the selected scope');
  assert(generationCalls === 0, 'Direct aggregate answers must not call Gemini');

  const generated = await answerAssistantQuestion({
    message: 'Summarize what the evidence means for local planning.',
    history: [{ role: 'user', content: 'Focus on service access.' }],
    geo: tamilNadu,
    generate,
  });
  assert(generated.provider === 'google', 'Free-form grounded answers should report the Google provider');
  assert(generated.model === 'unit-test-model', 'The actual model name must be returned');
  assert(generated.scope === 'Tamil Nadu', 'Generated answer must report the selected scope');
  assert(generationCalls === 1, 'Free-form questions should call Gemini once');

  const noGemini = await answerAssistantQuestion({
    message: 'Explain a topic not covered by the aggregate intents.',
    history: [],
    geo: tamilNadu,
  });
  assert(noGemini.provider === 'rules-based', 'No-key responses must be labeled rules based');
  assert(noGemini.note?.includes('not configured') === true, 'No-key responses must disclose the limitation');

  const { POST } = await import('../app/api/agent/route');
  const unauthorized = await POST(
    new Request('http://urbanmind.test/api/agent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'How many requests?' }),
    })
  );
  assert(unauthorized.status === 401, 'Unauthenticated Assistant requests must be rejected');

  console.log('✓ Direct/generated routing, geography, labels and permission check verified.');
}
