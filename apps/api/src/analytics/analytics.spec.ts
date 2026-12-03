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

  // 5. User-level overview across connected repositories
  {
    const { commitMetrics, prMetrics, reviewMetrics } = makeMockMetrics();
    const db = {
      client: {
        $queryRaw: makeQueryRawFn([
          [{ total_repos: BigInt(4) }],
          [{ total_commits: BigInt(120), unique_contributors: BigInt(6) }],
          [
            { state: 'OPEN', count: BigInt(2) },
            { state: 'CLOSED', count: BigInt(3) },
            { state: 'MERGED', count: BigInt(9) },
          ],
          [
            { state: 'APPROVED', count: BigInt(15) },
            { state: 'COMMENTED', count: BigInt(5) },
          ],
        ]),
      },
    } as any;

    const service = new AnalyticsService(db, commitMetrics, prMetrics, reviewMetrics);
    const overview = await service.getUserOverview({ userId: 'user-1' });
    assert.strictEqual(overview.summary.totalRepositories, 4);
    assert.strictEqual(overview.summary.totalCommits, 120);
    assert.strictEqual(overview.activity.uniqueContributors, 6);
    assert.strictEqual(overview.pullRequests.total, 14);
    assert.strictEqual(overview.pullRequests.mergeRatePercent, 75);
    assert.strictEqual(overview.reviews.total, 20);
    assert.strictEqual(overview.repositories.total, 4);
    assert.ok(overview.lastCalculatedAt);
    assert.strictEqual(overview.metadata.dataFreshness.status, 'fresh');
    console.log('✔ getUserOverview: aggregates metrics across connected repositories');
  }

  // 6. User-level activity trends
  {
    const { commitMetrics, prMetrics, reviewMetrics } = makeMockMetrics();
    const db = {
      client: {
        $queryRaw: makeQueryRawFn([
          [{ period: new Date('2024-03-01T00:00:00Z'), count: BigInt(5) }],
          [{ period: new Date('2024-03-01T00:00:00Z'), count: BigInt(2) }],
          [{ period: new Date('2024-03-01T00:00:00Z'), count: BigInt(1) }],
          [{ period: new Date('2024-03-01T00:00:00Z'), count: BigInt(3) }],
        ]),
      },
    } as any;

    const service = new AnalyticsService(db, commitMetrics, prMetrics, reviewMetrics);
    const activity = await service.getUserActivity({
      userId: 'user-1',
      from: new Date('2024-03-01'),
      to: new Date('2024-03-07'),
      granularity: 'day',
    });
    assert.strictEqual(activity.commits[0].count, 5);
    assert.strictEqual(activity.pullRequestsCreated[0].count, 2);
    assert.strictEqual(activity.pullRequestsMerged[0].count, 1);
    assert.strictEqual(activity.reviews[0].count, 3);
    console.log('✔ getUserActivity: returns daily/weekly activity trends');
  }

  // 7. User-level contributions per repository
  {
    const { commitMetrics, prMetrics, reviewMetrics } = makeMockMetrics();
    const db = {
      client: {
        $queryRaw: makeQueryRawFn([
          [
            {
              repository_id: 'repo-1',
              full_name: 'org/repo-1',
              commits: BigInt(30),
              pull_requests: BigInt(4),
              reviews: BigInt(8),
            },
          ],
        ]),
      },
    } as any;

    const service = new AnalyticsService(db, commitMetrics, prMetrics, reviewMetrics);
    const contributions = await service.getUserContributions({ userId: 'user-1' });
    assert.strictEqual(contributions.length, 1);
    assert.strictEqual(contributions[0].fullName, 'org/repo-1');
    assert.strictEqual(contributions[0].commits, 30);
    console.log('✔ getUserContributions: returns per-repository contribution breakdown');
  }

  // 8. Repository ownership verification
  {
    const { commitMetrics, prMetrics, reviewMetrics } = makeMockMetrics();
    const db = {
      client: {
        $queryRaw: makeQueryRawFn([]),
        repository: {
          findUnique: async ({ where }: any) =>
            where.id === 'repo-1' ? { id: 'repo-1', workspaceId: 'ws-1' } : null,
        },
        workspaceMember: {
          findUnique: async ({ where }: any) =>
            where.workspaceId_userId.userId === 'user-1' ? { id: 'wm-1' } : null,
        },
      },
    } as any;

    const service = new AnalyticsService(db, commitMetrics, prMetrics, reviewMetrics);
    await service.verifyRepositoryOwnership('repo-1', 'user-1');

    let threwNotFound = false;
    try {
      await service.verifyRepositoryOwnership('missing-repo', 'user-1');
    } catch {
      threwNotFound = true;
    }
    assert.strictEqual(threwNotFound, true, 'throws when repository does not exist');

    let threwForbidden = false;
    try {
      await service.verifyRepositoryOwnership('repo-1', 'other-user');
    } catch {
      threwForbidden = true;
    }
    assert.strictEqual(threwForbidden, true, 'throws when user is not a workspace member');
    console.log('✔ verifyRepositoryOwnership: enforces repository existence and workspace membership');
  }

  // 9. Repository activity & contributors
  {
    const { commitMetrics, prMetrics, reviewMetrics } = makeMockMetrics({ uniqueContributors: 3 });
    commitMetrics.getWeeklyCommitCounts = async () => [{ date: '2024-03-04', count: 11 }];
    reviewMetrics.getUniqueReviewers = async () => ({
      resolvedCount: 2,
      unresolvedCount: 0,
      totalCount: 2,
      reviewers: [],
    });

    const db = { client: { $queryRaw: makeQueryRawFn([]) } } as any;
    const service = new AnalyticsService(db, commitMetrics, prMetrics, reviewMetrics);

    const activity = await service.getRepositoryActivity({
      repositoryId: 'repo-1',
      from: new Date('2024-03-01'),
      to: new Date('2024-03-10'),
      granularity: 'week',
    });
    assert.strictEqual(activity.granularity, 'week');
    assert.strictEqual(activity.commits[0].count, 11);

    const contributors = await service.getRepositoryContributors({ repositoryId: 'repo-1' });
    assert.strictEqual(contributors.commitContributors.totalCount, 3);
    assert.strictEqual(contributors.reviewers.totalCount, 2);
    console.log('✔ getRepositoryActivity & getRepositoryContributors: return weekly trends and contributors');
  }

  // 10. Snapshot-first read & stale/unavailable analytics error handling
  {
    const { commitMetrics, prMetrics, reviewMetrics } = makeMockMetrics();
    const db = {
      client: {
        $queryRaw: makeQueryRawFn([]),
        metricSnapshot: {
          findFirst: async () => ({
            id: 'snap-hit-1',
            totalCommits: 99,
            uniqueContributors: 7,
            totalPullRequests: 10,
            openPullRequests: 2,
            closedPullRequests: 2,
            mergedPullRequests: 6,
            mergeRate: 75,
            averageTimeToMerge: 1800,
            totalReviews: 12,
            approvedReviews: 8,
            changesRequested: 2,
          }),
        },
        repository: {
          findUnique: async ({ where }: any) => {
            if (where.id === 'unsynced-repo') return { id: 'unsynced-repo', lastSyncedAt: null };
            if (where.id === 'stale-repo') return { id: 'stale-repo', lastSyncedAt: new Date('2020-01-01T00:00:00Z') };
            return { id: 'fresh-repo', lastSyncedAt: new Date() };
          },
        },
      },
    } as any;

    const service = new AnalyticsService(db, commitMetrics, prMetrics, reviewMetrics);
    const snapResult = await service.getRepositoryAnalytics({
      repositoryId: 'fresh-repo',
      from: new Date('2024-03-01T00:00:00Z'),
      to: new Date('2024-03-01T23:59:59Z'),
    });
    assert.strictEqual(snapResult.commits.total, 99);
    assert.strictEqual(snapResult.cached, true);

    await service.assertAnalyticsFresh('fresh-repo', 24);

    let threwUnavailable = false;
    try {
      await service.assertAnalyticsFresh('unsynced-repo', 24);
    } catch {
      threwUnavailable = true;
    }
    assert.strictEqual(threwUnavailable, true);

    let threwStale = false;
    try {
      await service.assertAnalyticsFresh('stale-repo', 24);
    } catch {
      threwStale = true;
    }
    assert.strictEqual(threwStale, true);
    console.log('✔ snapshot-first read & assertAnalyticsFresh: handles snapshots, unavailable, and stale analytics');
  }

  console.log('\n✅ All AnalyticsService tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
