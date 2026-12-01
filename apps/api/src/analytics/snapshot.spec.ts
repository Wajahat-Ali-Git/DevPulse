import * as assert from 'node:assert';
import { SnapshotService } from './snapshot.service';

// ---------------------------------------------------------------------------
// In-memory mock DatabaseService for MetricSnapshot
// ---------------------------------------------------------------------------

function makeMockDatabase() {
  const rows: any[] = [];
  let seq = 1;

  const mockClient = {
    metricSnapshot: {
      findFirst: async ({ where }: any) => {
        return (
          rows.find(
            (r) =>
              r.userId === where.userId &&
              r.repositoryId === where.repositoryId &&
              r.periodType === where.periodType &&
              r.periodStart.getTime() === where.periodStart.getTime(),
          ) ?? null
        );
      },
      create: async ({ data }: any) => {
        const record = { id: `snap-${seq++}`, ...data, createdAt: new Date(), updatedAt: new Date() };
        rows.push(record);
        return record;
      },
      update: async ({ where, data }: any) => {
        const idx = rows.findIndex((r) => r.id === where.id);
        rows[idx] = { ...rows[idx], ...data, updatedAt: new Date() };
        return rows[idx];
      },
      findMany: async ({ where }: any) => {
        return rows.filter((r) => {
          if (where.userId && r.userId !== where.userId) return false;
          if (where.repositoryId !== undefined && r.repositoryId !== where.repositoryId) return false;
          if (where.periodType && r.periodType !== where.periodType) return false;
          return true;
        });
      },
    },
  };

  return { client: mockClient, _rows: rows };
}

function makeMockAnalyticsService() {
  let repoCommits = 12;
  return {
    setRepoCommits(n: number) {
      repoCommits = n;
    },
    getRepositoryAnalytics: async ({ repositoryId }: any) => ({
      repositoryId,
      period: { from: null, to: null },
      commits: { total: repoCommits, uniqueContributors: 3, trend: [] },
      pullRequests: {
        total: 5,
        open: 1,
        closed: 1,
        merged: 3,
        mergeRatePercent: 75,
        durations: { avgSecondsToMerge: 3600, avgSecondsToClose: 4000 },
        createdTrend: [],
        mergedTrend: [],
      },
      reviews: {
        total: 8,
        approved: 5,
        changesRequested: 1,
        commented: 2,
        dismissed: 0,
        totalIncludingDismissed: 8,
        perPr: { totalReviews: 8, totalPullRequests: 5, avgReviewsPerPr: 1.6 },
        durations: { avgSecondsToFirstReview: 900 },
        trend: [],
      },
      cached: false,
    }),
    getUserAnalytics: async ({ userId }: any) => ({
      userId,
      workspaceId: null,
      period: { from: null, to: null },
      commits: { total: 7, repositoriesContributed: 2 },
      pullRequests: { total: 2, open: 0, closed: 0, merged: 2, mergeRatePercent: 100 },
      reviews: { total: 4, approved: 3, changesRequested: 0, commented: 1, dismissed: 0 },
      cached: false,
    }),
  } as any;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

async function runTests() {
  console.log('Running SnapshotService Unit Tests...');

  const periodStart = new Date('2024-03-01T00:00:00Z');
  const periodEnd = new Date('2024-03-01T23:59:59Z');

  // 1. Creates a new repository-level daily snapshot and upserts on recalculation
  {
    const db = makeMockDatabase();
    const analytics = makeMockAnalyticsService();
    const service = new SnapshotService(db as any, analytics);

    const created = await service.calculateAndUpsertSnapshot({
      userId: 'user-1',
      repositoryId: 'repo-1',
      periodType: 'DAILY',
      periodStart,
      periodEnd,
    });

    assert.strictEqual(created.totalCommits, 12);
    assert.strictEqual(created.mergedPullRequests, 3);
    assert.strictEqual(created.mergeRate, 75);
    assert.strictEqual(created.averageTimeToMerge, 3600);
    assert.strictEqual(db._rows.length, 1);

    // Recalculate after source data changes -> updates existing row, no duplicate
    analytics.setRepoCommits(19);
    const updated = await service.calculateAndUpsertSnapshot({
      userId: 'user-1',
      repositoryId: 'repo-1',
      periodType: 'DAILY',
      periodStart,
      periodEnd,
    });

    assert.strictEqual(updated.id, created.id, 'must update existing snapshot');
    assert.strictEqual(updated.totalCommits, 19);
    assert.strictEqual(db._rows.length, 1, 'must not create duplicate snapshot');
    console.log('✔ calculateAndUpsertSnapshot: creates and upserts repository snapshot');
  }

  // 2. Account-level weekly snapshot (repositoryId = null)
  {
    const db = makeMockDatabase();
    const analytics = makeMockAnalyticsService();
    const service = new SnapshotService(db as any, analytics);

    const snap = await service.calculateAndUpsertSnapshot({
      userId: 'user-1',
      repositoryId: null,
      periodType: 'WEEKLY',
      periodStart: new Date('2024-03-04T00:00:00Z'),
      periodEnd: new Date('2024-03-10T23:59:59Z'),
    });

    assert.strictEqual(snap.repositoryId, null);
    assert.strictEqual(snap.periodType, 'WEEKLY');
    assert.strictEqual(snap.totalCommits, 7);
    assert.strictEqual(snap.approvedReviews, 3);
    console.log('✔ calculateAndUpsertSnapshot: supports account-level weekly snapshot (repositoryId = null)');
  }

  // 3. getSnapshots filters by userId and periodType
  {
    const db = makeMockDatabase();
    const analytics = makeMockAnalyticsService();
    const service = new SnapshotService(db as any, analytics);

    await service.calculateAndUpsertSnapshot({
      userId: 'user-1',
      repositoryId: 'repo-1',
      periodType: 'DAILY',
      periodStart,
      periodEnd,
    });
    await service.calculateAndUpsertSnapshot({
      userId: 'user-1',
      repositoryId: null,
      periodType: 'WEEKLY',
      periodStart: new Date('2024-03-04T00:00:00Z'),
      periodEnd: new Date('2024-03-10T23:59:59Z'),
    });

    const weeklyOnly = await service.getSnapshots({ userId: 'user-1', periodType: 'WEEKLY' });
    assert.strictEqual(weeklyOnly.length, 1);
    assert.strictEqual(weeklyOnly[0].periodType, 'WEEKLY');
    console.log('✔ getSnapshots: filters preserved historical snapshots');
  }

  console.log('\n✅ All SnapshotService tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});

