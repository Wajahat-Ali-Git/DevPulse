import * as assert from 'node:assert';
import { HttpException } from '@nestjs/common';
import { AnalyticsRateLimitGuard } from './guards/analytics-rate-limit.guard';

function makeExecutionContext(userId: string): any {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ user: { sub: userId }, ip: '127.0.0.1' }),
    }),
  };
}

async function runTests() {
  console.log('Running Analytics Security & Rate Limit Tests...');

  const guard = new AnalyticsRateLimitGuard();
  const ctx = makeExecutionContext('user-rate-1');

  for (let i = 0; i < 60; i++) {
    assert.strictEqual(guard.canActivate(ctx), true);
  }

  let threwRateLimit = false;
  try {
    guard.canActivate(ctx);
  } catch (err) {
    threwRateLimit = err instanceof HttpException && err.getStatus() === 429;
  }
  assert.strictEqual(threwRateLimit, true, 'must return 429 when rate limit exceeded');

  // Different user has separate bucket
  assert.strictEqual(guard.canActivate(makeExecutionContext('user-rate-2')), true);
  console.log('✔ AnalyticsRateLimitGuard: enforces per-user rate limits (429 Too Many Requests)');

  console.log('\n✅ All Analytics Security tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
