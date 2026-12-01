import * as assert from 'node:assert';
import { ReviewMetricsService } from './review-metrics.service';

// ---------------------------------------------------------------------------
// Mock DatabaseService
// ---------------------------------------------------------------------------

function makeQueryRawFn(resultsQueue: any[][]) {
  let callIndex = 0;
  const fn = async (..._args: any[]) => {
    const result = resultsQueue[callIndex] ?? [];
    callIndex++;
    return result;
  };
  return fn as any;
}

function makeMockDatabase(resultsQueue: any[][] = []) {
  const mockClient = {
    $queryRaw: makeQueryRawFn(resultsQueue),
  };
  return { client: mockClient };
}

function bigint(n: number): bigint {
  return BigInt(n);
}

function dateRow(isoDate: string, count: number) {
  return { period: new Date(isoDate), count: bigint(count) };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

async function runTests() {
  console.log('Running ReviewMetricsService Unit Tests...');

  // -------------------------------------------------------------------------
  // getCountSummary
  // -------------------------------------------------------------------------

  {
    const mockRows = [
      { state: 'APPROVED', count: bigint(12) },
      { state: 'CHANGES_REQUESTED', count: bigint(3) },
      { state: 'COMMENTED', count: bigint(5) },
      { state: 'DISMISSED', count: bigint(2) },
    ];
    const db = makeMockDatabase([mockRows]) as any;
    const service = new ReviewMetricsService(db);

    const summary = await service.getCountSummary({ repositoryId: 'repo-1' });

    assert.strictEqual(summary.approved, 12);
    assert.strictEqual(summary.changesRequested, 3);
    assert.strictEqual(summary.commented, 5);
    assert.strictEqual(summary.dismissed, 2);
    assert.strictEqual(summary.total, 20, 'total excludes dismissed');
    assert.strictEqual(summary.totalIncludingDismissed, 22);
    console.log('✔ getCountSummary: aggregates active states and separates dismissed reviews');
  }

  {
    const db = makeMockDatabase([[]]) as any;
    const service = new ReviewMetricsService(db);

    const summary = await service.getCountSummary({});
    assert.deepStrictEqual(summary, {
      total: 0,
      approved: 0,
      changesRequested: 0,
      commented: 0,
      dismissed: 0,
      totalIncludingDismissed: 0,
    });
    console.log('✔ getCountSummary: returns zeroes when no reviews exist');
  }

  // -------------------------------------------------------------------------
  // getUniqueReviewers
  // -------------------------------------------------------------------------

  {
    const mockRows = [
      { author_user_id: 'user-1', author_username: 'alice', review_count: bigint(8) },
      { author_user_id: null, author_username: 'external-bot', review_count: bigint(4) },
    ];
    const db = makeMockDatabase([mockRows]) as any;
    const service = new ReviewMetricsService(db);

    const result = await service.getUniqueReviewers({});
    assert.strictEqual(result.totalCount, 2);
    assert.strictEqual(result.resolvedCount, 1);
    assert.strictEqual(result.unresolvedCount, 1);
    assert.strictEqual(result.reviewers[0].isResolved, true);
    assert.strictEqual(result.reviewers[1].isResolved, false);
    assert.strictEqual(result.reviewers[1].authorUserId, null);
    console.log('✔ getUniqueReviewers: handles resolved and missing reviewer identities');
  }

  // -------------------------------------------------------------------------
  // getReviewsPerPr
  // -------------------------------------------------------------------------

  {
    const db = makeMockDatabase([[{ total_reviews: bigint(15), total_prs: bigint(6) }]]) as any;
    const service = new ReviewMetricsService(db);

    const result = await service.getReviewsPerPr({ repositoryId: 'repo-1' });
    assert.strictEqual(result.totalReviews, 15);
    assert.strictEqual(result.totalPullRequests, 6);
    assert.strictEqual(result.avgReviewsPerPr, 2.5);
    console.log('✔ getReviewsPerPr: calculates average reviews per PR');
  }

  {
    const db = makeMockDatabase([[{ total_reviews: bigint(0), total_prs: bigint(0) }]]) as any;
    const service = new ReviewMetricsService(db);

    const result = await service.getReviewsPerPr({});
    assert.strictEqual(result.avgReviewsPerPr, null);
    console.log('✔ getReviewsPerPr: returns null average when 0 PRs');
  }

  // -------------------------------------------------------------------------
  // getAverageTimeToFirstReview
  // -------------------------------------------------------------------------

  {
    const db = makeMockDatabase([[{ avg_seconds: '3600.75' }]]) as any;
    const service = new ReviewMetricsService(db);

    const result = await service.getAverageTimeToFirstReview({ repositoryId: 'repo-1' });
    assert.strictEqual(result.avgSecondsToFirstReview, 3601);
    console.log('✔ getAverageTimeToFirstReview: rounds valid average seconds');
  }

  {
    const db = makeMockDatabase([[{ avg_seconds: null }]]) as any;
    const service = new ReviewMetricsService(db);

    const result = await service.getAverageTimeToFirstReview({});
    assert.strictEqual(result.avgSecondsToFirstReview, null);
    console.log('✔ getAverageTimeToFirstReview: returns null when insufficient timestamp data');
  }

  // -------------------------------------------------------------------------
  // getReviewActivityTrend
  // -------------------------------------------------------------------------

  {
    const rawRows = [
      dateRow('2024-03-01T00:00:00Z', 4),
      dateRow('2024-03-02T00:00:00Z', 9),
    ];
    const db = makeMockDatabase([rawRows]) as any;
    const service = new ReviewMetricsService(db);

    const result = await service.getReviewActivityTrend({
      from: new Date('2024-03-01'),
      to: new Date('2024-03-07'),
      granularity: 'day',
    });
    assert.deepStrictEqual(result, [
      { date: '2024-03-01', count: 4 },
      { date: '2024-03-02', count: 9 },
    ]);
    console.log('✔ getReviewActivityTrend: maps daily review trend counts');
  }

  console.log('\n✅ All ReviewMetricsService tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
