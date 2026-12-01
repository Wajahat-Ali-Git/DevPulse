import { Worker, Job } from 'bullmq';
import { DatabaseClient } from '@devpulse/database';
import { config } from '@devpulse/config';
import { Logger } from '@devpulse/logger';

export const ANALYTICS_CALCULATION_QUEUE = 'analytics-calculations';

export interface AnalyticsJobData {
  runId: string;
  jobId: string;
  userId?: string | null;
  repositoryId?: string | null;
  periodType: 'DAILY' | 'WEEKLY';
  periodStart: string;
  periodEnd: string;
  trigger: string;
  correlationId?: string;
}

export class AnalyticsWorker {
  private readonly logger = new Logger({ service: 'worker', context: 'AnalyticsWorker' });
  private worker: Worker | null = null;

  constructor(private readonly db: DatabaseClient) {}

  start(): void {
    if (this.worker) return;

    this.worker = new Worker<AnalyticsJobData>(
      ANALYTICS_CALCULATION_QUEUE,
      async (job: Job<AnalyticsJobData>) => this.processJob(job),
      {
        connection: { url: config.redis.url },
        concurrency: 3,
      },
    );

    this.worker.on('failed', (job, err) => {
      this.logger.error('Analytics calculation job failed', err, {
        jobId: job?.id,
        runId: job?.data?.runId,
      });
    });

    this.logger.info('AnalyticsWorker started', { queue: ANALYTICS_CALCULATION_QUEUE });
  }

  async stop(): Promise<void> {
    if (this.worker) {
      await this.worker.close();
      this.worker = null;
    }
  }

  async processJob(job: Job<AnalyticsJobData>): Promise<void> {
    const { runId, jobId, userId, repositoryId, periodType, periodStart, periodEnd } = job.data;

    await this.db.client.analyticsCalculationRun.update({
      where: { id: runId },
      data: { status: 'PROCESSING', startedAt: new Date(), error: null },
    });

    try {
      const start = new Date(periodStart);
      const end = new Date(periodEnd);

      // Idempotent snapshot recalculation
      if (userId) {
        const existing = await this.db.client.metricSnapshot.findFirst({
          where: { userId, repositoryId: repositoryId ?? null, periodType, periodStart: start },
        });

        const totalCommits = await this.db.client.commit.count({
          where: {
            ...(repositoryId ? { repositoryId } : { authorUserId: userId }),
            authorDate: { gte: start, lte: end },
          },
        });

        const data = {
          periodEnd: end,
          totalCommits,
          calculatedAt: new Date(),
        };

        if (existing) {
          await this.db.client.metricSnapshot.update({
            where: { id: existing.id },
            data,
          });
        } else {
          await this.db.client.metricSnapshot.create({
            data: {
              userId,
              repositoryId: repositoryId ?? null,
              periodType,
              periodStart: start,
              ...data,
            },
          });
        }
      }

      await this.db.client.analyticsCalculationRun.update({
        where: { id: runId },
        data: { status: 'COMPLETED', completedAt: new Date() },
      });

      this.logger.info('Analytics calculation completed', { jobId, runId, repositoryId });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await this.db.client.analyticsCalculationRun.update({
        where: { id: runId },
        data: { status: 'FAILED', error: message, completedAt: new Date() },
      });
      throw err;
    }
  }
}
