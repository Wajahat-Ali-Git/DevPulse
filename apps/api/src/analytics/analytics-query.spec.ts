import * as assert from 'node:assert';
import { BadRequestException } from '@nestjs/common';
import { parseAndValidateAnalyticsQuery } from './dto/analytics-query.dto';

async function runTests() {
  console.log('Running AnalyticsQueryDto Validation Tests...');

  // 1. Applies UTC boundaries and defaults
  {
    const parsed = parseAndValidateAnalyticsQuery({
      from: '2024-03-01T14:00:00Z',
      to: '2024-03-10T08:30:00Z',
      period: 'week',
    });

    assert.strictEqual(parsed.from?.toISOString(), '2024-03-01T00:00:00.000Z');
    assert.strictEqual(parsed.to?.toISOString(), '2024-03-10T23:59:59.999Z');
    assert.strictEqual(parsed.period, 'week');
    assert.strictEqual(parsed.page, 1);
    assert.strictEqual(parsed.limit, 20);
    console.log('✔ parseAndValidateAnalyticsQuery: applies UTC boundaries and defaults');
  }

  // 2. Rejects invalid date ranges (from > to)
  {
    let threw = false;
    try {
      parseAndValidateAnalyticsQuery({
        from: '2024-03-15',
        to: '2024-03-01',
      });
    } catch (err) {
      threw = err instanceof BadRequestException;
    }
    assert.strictEqual(threw, true, 'must reject from > to');
    console.log('✔ parseAndValidateAnalyticsQuery: rejects invalid date ranges');
  }

  // 3. Clamps pagination limits
  {
    const parsed = parseAndValidateAnalyticsQuery({
      page: 2,
      limit: 500,
    });
    assert.strictEqual(parsed.page, 2);
    assert.strictEqual(parsed.limit, 100);
    console.log('✔ parseAndValidateAnalyticsQuery: clamps pagination limit to max 100');
  }

  console.log('\n✅ All AnalyticsQueryDto tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
