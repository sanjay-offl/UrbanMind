import { runAssistantRoutingTests } from './assistant-routing.test';
import { runCivicAiTests } from './civic-ai.test';
import { runRateLimitTests } from './rate-limit.test';

export async function runAiWorkflowTests() {
  await runCivicAiTests();
  await runAssistantRoutingTests();
  runRateLimitTests();
}
