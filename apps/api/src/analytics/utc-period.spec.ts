import * as assert from 'node:assert';
import {
  toUtcStartOfDay,
  toUtcEndOfDay,
  getUtcDailyPeriod,
  getUtcWeeklyPeriod,
  normalizeUtcDateRange,
} from './utc-period.util';

async function runTests() {
  console.log('Running UTC Period Utility Tests...');

  // 1. Daily boundaries
  {
    const input = new Date('2024-03-15T14:32:10.500Z');
    const { periodStart, periodEnd } = getUtcDailyPeriod(input);
    assert.strictEqual(periodStart.toISOString(), '2024-03-15T00:00:00.000Z');
    assert.strictEqual(periodEnd.toISOString(), '2024-03-15T23:59:59.999Z');
    console.log('✔ getUtcDailyPeriod: normalizes to UTC day start and end');
  }

  // 2. Weekly boundaries (ISO Monday - Sunday)
  {
    // 2024-03-15 is a Friday -> Monday is 2024-03-11, Sunday is 2024-03-17
    const input = new Date('2024-03-15T10:00:00Z');
    const { periodStart, periodEnd } = getUtcWeeklyPeriod(input);
    assert.strictEqual(periodStart.toISOString(), '2024-03-11T00:00:00.000Z');
    assert.strictEqual(periodEnd.toISOString(), '2024-03-17T23:59:59.999Z');
    console.log('✔ getUtcWeeklyPeriod: normalizes to UTC Monday-Sunday boundaries');
  }

  // 3. Date range normalization
  {
    const { from, to } = normalizeUtcDateRange(
      new Date('2024-03-01T12:00:00Z'),
      new Date('2024-03-31T08:00:00Z'),
    );
    assert.strictEqual(from?.toISOString(), toUtcStartOfDay(new Date('2024-03-01T00:00:00Z')).toISOString());
    assert.strictEqual(to?.toISOString(), toUtcEndOfDay(new Date('2024-03-31T00:00:00Z')).toISOString());
    console.log('✔ normalizeUtcDateRange: aligns range endpoints to UTC day boundaries');
  }

  console.log('\n✅ All UTC Period Utility tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
