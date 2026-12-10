import { checkRateLimit } from '../lib/rate-limit';

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(`Assertion failed: ${message}`);
}

export function runRateLimitTests() {
  const request = new Request('https://urbanmind.test/api/agent', {
    headers: { 'x-real-ip': 'rate-limit-test-client' },
  });
  assert(checkRateLimit(request, 'test-route', 2, 1000, 100), 'First request should pass');
  assert(checkRateLimit(request, 'test-route', 2, 1000, 100), 'Second request should pass');
  assert(!checkRateLimit(request, 'test-route', 2, 1000, 100), 'Requests above the limit should fail');
  assert(checkRateLimit(request, 'test-route', 2, 1000, 1100), 'Window should reset at expiry');
  console.log('✓ Process-local rate limit and reset behavior verified.');
}
