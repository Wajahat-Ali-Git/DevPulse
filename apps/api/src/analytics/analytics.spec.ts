import * as assert from 'node:assert';
import { AnalyticsService } from './analytics.service';

// ---------------------------------------------------------------------------
// Mock helpers
// ---------------------------------------------------------------------------

function makeQueryRawFn(resultsQueue: any[][]) {
  let callIndex = 0;
  return (async (..._args: any[]) => {
    const result = resultsQueue[callIndex] ?? [];
    callIndex++;
    return result;
  }) as any;
}

function makeMockMetrics(overrides: {
  totalCommits?: number;
  uniqueContributors?: number;
} = {}) {
  const commitMetrics = {
    getTotalCommits: async () => overrides.totalCommits ?? 0,
    getUniqueContributors: async () => ({
      resolvedCount: overrides.uniqueContributors ?? 0,
      unresolvedCount: 0,
      totalCount: overrides.uniqueContributors ?? 0,
      contributors: [],
    }),
    getDailyCommitCounts: async () => [],
  } as any;

  const prMetrics = {
    getCountSummary: async () => ({
      total: 0,
      open: 0,
      closed: 0,
      merged: 0,
      mergeRatePercent: null,
    }),
    getDurationMetrics: async () => ({
      avgSecondsToMerge: null,
      avgSecondsToClose: null,
    }),
    getPrsCreatedOverTime: async () => [],
    getPrsMergedOverTime: async () => [],
  } as any;

  const reviewMetrics = {
    getCountSummary: async () => ({
      total: 0,
      approved: 0,
      changesRequested: 0,
      commented: 0,
      dismissed: 0,
      totalIncludingDismissed: 0,
    }),
    getReviewsPerPr: async () => ({
      totalReviews: 0,
      totalPullRequests: 0,
      avgReviewsPerPr: null,
    }),
    getAverageTimeToFirstReview: async () => ({
      avgSecondsToFirstReview: null,
    }),
    getReviewActivityTrend: async () => [],
  } as any;

  return { commitMetrics, prMetrics, reviewMetrics };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

async function runTests() {
  console.log('Running AnalyticsService Unit Tests...');

  // 1. Repository-level aggregation & caching
  {
    let commitCalls = 0;
    const { commitMetrics, prMetrics, reviewMetrics } = makeMockMetrics({
      totalCommits: 25,
      uniqueContributors: 4,
    });
    commitMetrics.getTotalCommits = async () => {
      commitCalls++;
      return 25;
    };

    const db = { client: { $queryRaw: makeQueryRawFn([]) } } as any;
    const service = new AnalyticsService(db, commitMetrics, prMetrics, reviewMetrics);

    const from = new Date('2024-01-01T00:00:00Z');
    const to = new Date('2024-01-31T00:00:00Z');

    const first = await service.getRepositoryAnalytics({
      repositoryId: 'repo-1',
      from,
      to,
    });

    assert.strictEqual(first.repositoryId, 'repo-1');
    assert.strictEqual(first.commits.total, 25);
    assert.strictEqual(first.commits.uniqueContributors, 4);
    assert.strictEqual(first.cached, false);
    assert.strictEqual(commitCalls, 1);

    // Second call with same historical range should hit cache
    const second = await service.getRepositoryAnalytics({
      repositoryId: 'repo-1',
      from,
      to,
    });
    assert.strictEqual(second.cached, true);
    assert.strictEqual(commitCalls, 1, 'should not recalculate cached historical range');
    console.log('✔ getRepositoryAnalytics: aggregates metrics and caches historical ranges');
  }

  // 2. Empty dataset handling for repository
  {
    const { commitMetrics, prMetrics, reviewMetrics } = makeMockMetrics();
    const db = { client: { $queryRaw: makeQueryRawFn([]) } } as any;
    const service = new AnalyticsService(db, commitMetrics, prMetrics, reviewMetrics);

    const res = await service.getRepositoryAnalytics({ repositoryId: 'empty-repo' });
    assert.strictEqual(res.commits.total, 0);
    assert.strictEqual(res.pullRequests.total, 0);
    assert.strictEqual(res.pullRequests.mergeRatePercent, null);
    assert.strictEqual(res.reviews.total, 0);
    assert.strictEqual(res.reviews.perPr.avgReviewsPerPr, null);
    console.log('✔ getRepositoryAnalytics: handles empty datasets cleanly');
  }

  // 3. User-level aggregation
  {
    const { commitMetrics, prMetrics, reviewMetrics } = makeMockMetrics();
    const db = {
      client: {
        $queryRaw: makeQueryRawFn([
          [{ total_commits: BigInt(18), repo_count: BigInt(3) }],
          [
            { state: 'MERGED', count: BigInt(6) },
            { state: 'CLOSED', count: BigInt(2) },
            { state: 'OPEN', count: BigInt(1) },
          ],
          [
            { state: 'APPROVED', count: BigInt(10) },
            { state: 'COMMENTED', count: BigInt(4) },
          ],
        ]),
      },
    } as any;

    const service = new AnalyticsService(db, commitMetrics, prMetrics, reviewMetrics);
    const res = await service.getUserAnalytics({
      userId: 'user-1',
      workspaceId: 'ws-1',
      from: new Date('2024-01-01'),
      to: new Date('2024-01-31'),
    });

    assert.strictEqual(res.commits.total, 18);
    assert.strictEqual(res.commits.repositoriesContributed, 3);
    assert.strictEqual(res.pullRequests.total, 9);
    assert.strictEqual(res.pullRequests.merged, 6);
    assert.strictEqual(res.pullRequests.mergeRatePercent, 75);
    assert.strictEqual(res.reviews.total, 14);
    assert.strictEqual(res.reviews.approved, 10);
    assert.strictEqual(res.cached, false);
    console.log('✔ getUserAnalytics: aggregates commits, PRs, and reviews for a user');
  }

  // 4. User-level empty dataset handling
  {
    const { commitMetrics, prMetrics, reviewMetrics } = makeMockMetrics();
    const db = { client: { $queryRaw: makeQueryRawFn([[], [], []]) } } as any;
    const service = new AnalyticsService(db, commitMetrics, prMetrics, reviewMetrics);

    const res = await service.getUserAnalytics({ userId: 'empty-user' });
    assert.strictEqual(res.commits.total, 0);
    assert.strictEqual(res.pullRequests.total, 0);
    assert.strictEqual(res.pullRequests.mergeRatePercent, null);
    assert.strictEqual(res.reviews.total, 0);
    console.log('✔ getUserAnalytics: handles empty datasets cleanly');
  }

  console.log('\n✅ All AnalyticsService tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
