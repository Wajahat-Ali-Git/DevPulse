import * as assert from 'node:assert';
import { AnalyticsQueueService } from './analytics-queue.service';

// ---------------------------------------------------------------------------
// Mock DatabaseService & BullMQ Queue
// ---------------------------------------------------------------------------

function makeMockDatabase(existingRun: any = null) {
  let runSeq = 1;
  const runs: any[] = existingRun ? [existingRun] : [];

  const mockClient = {
    analyticsCalculationRun: {
      findUnique: async ({ where }: any) =>
        runs.find((r) => r.jobId === where.jobId) ?? null,
      upsert: async ({ where, update, create }: any) => {
        const idx = runs.findIndex((r) => r.jobId === where.jobId);
        if (idx >= 0) {
          runs[idx] = { ...runs[idx], ...update };
          return runs[idx];
        }
        const created = { id: `run-${runSeq++}`, ...create };
        runs.push(created);
        return created;
      },
    },
  };

  return { client: mockClient, _runs: runs };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

async function runTests() {
  console.log('Running AnalyticsQueueService Unit Tests...');

  // 1. Deterministic jobId & priority calculation
  {
    const db = makeMockDatabase();
    const service = new AnalyticsQueueService(db as any);

    const jobId = service.buildJobId({
      userId: 'user-1',
      repositoryId: 'repo-1',
      periodType: 'DAILY',
      periodStart: new Date('2024-03-01T00:00:00Z'),
    });
    assert.strictEqual(jobId, 'analytics:user-1:repo-1:DAILY:2024-03-01');

    assert.strictEqual(service.computePriority('webhook', 'repo-1'), 1);
    assert.strictEqual(service.computePriority('sync_completed', 'repo-1'), 1);
    assert.strictEqual(service.computePriority('manual', 'repo-1'), 3);
    assert.strictEqual(service.computePriority('scheduled', null), 5);
    console.log('✔ buildJobId & computePriority: prioritizes affected repositories');
  }

  // 2. Deduplicates active (QUEUED / PROCESSING) calculation jobs
  {
    const db = makeMockDatabase({
      id: 'run-existing',
      jobId: 'analytics:user-1:repo-1:DAILY:2024-03-01',
      status: 'PROCESSING',
    });
    const service = new AnalyticsQueueService(db as any);

    const result = await service.enqueueCalculation({
      userId: 'user-1',
      repositoryId: 'repo-1',
      periodType: 'DAILY',
      periodStart: new Date('2024-03-01T00:00:00Z'),
      periodEnd: new Date('2024-03-01T23:59:59Z'),
      trigger: 'webhook',
    });

    assert.strictEqual(result.enqueued, false);
    assert.strictEqual(result.deduplicated, true);
    assert.strictEqual(result.runId, 'run-existing');
    console.log('✔ enqueueCalculation: prevents duplicate active calculation jobs');
  }

  // 3. Enqueues new job when no active run exists (mocking getQueue)
  {
    const db = makeMockDatabase();
    const service = new AnalyticsQueueService(db as any);
    const addedJobs: any[] = [];
    (service as any).getQueue = () => ({
      add: async (name: string, data: any, opts: any) => {
        addedJobs.push({ name, data, opts });
      },
    });

    const result = await service.enqueueCalculation({
      userId: 'user-1',
      repositoryId: 'repo-1',
      periodType: 'DAILY',
      periodStart: new Date('2024-03-02T00:00:00Z'),
      periodEnd: new Date('2024-03-02T23:59:59Z'),
      trigger: 'sync_completed',
    });

    assert.strictEqual(result.enqueued, true);
    assert.strictEqual(result.deduplicated, false);
    assert.strictEqual(result.priority, 1);
    assert.strictEqual(addedJobs.length, 1);
    assert.strictEqual(addedJobs[0].opts.jobId, result.jobId);
    console.log('✔ enqueueCalculation: records QUEUED run and enqueues BullMQ job');
  }

  console.log('\n✅ All AnalyticsQueueService tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
