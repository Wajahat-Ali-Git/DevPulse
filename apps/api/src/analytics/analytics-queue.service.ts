import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import { SnapshotPeriodType } from '@devpulse/database';
import { config } from '@devpulse/config';
import { Logger } from '@devpulse/logger';
import { DatabaseService } from '../database.service';

export const ANALYTICS_CALCULATION_QUEUE = 'analytics-calculations';

export type CalculationTriggerType =
  | 'manual'
  | 'scheduled'
  | 'sync_completed'
  | 'webhook';

export interface EnqueueCalculationOptions {
  userId?: string | null;
  repositoryId?: string | null;
  periodType: SnapshotPeriodType;
  periodStart: Date;
  periodEnd: Date;
  trigger: CalculationTriggerType;
  correlationId?: string;
}

export interface EnqueueCalculationResult {
  jobId: string;
  runId: string;
  enqueued: boolean;
  deduplicated: boolean;
  priority: number;
}

@Injectable()
export class AnalyticsQueueService implements OnModuleDestroy {
  private readonly logger = new Logger({ service: 'api', context: 'AnalyticsQueueService' });
  private queue: Queue | null = null;

  constructor(private readonly database: DatabaseService) {}

  private getQueue(): Queue {
    if (!this.queue) {
      this.queue = new Queue(ANALYTICS_CALCULATION_QUEUE, {
        connection: { url: config.redis.url },
        defaultJobOptions: {
          attempts: 3,
          backoff: { type: 'exponential', delay: 2000 },
          removeOnComplete: 100,
          removeOnFail: 200,
        },
      });
    }
    return this.queue;
  }

  async onModuleDestroy(): Promise<void> {
    if (this.queue) {
      await this.queue.close();
      this.queue = null;
    }
  }

  /**
   * Builds a deterministic job identifier for deduplication.
   */
  buildJobId(options: {
    userId?: string | null;
    repositoryId?: string | null;
    periodType: SnapshotPeriodType;
    periodStart: Date;
  }): string {
    const scopeUser = options.userId ?? 'all';
    const scopeRepo = options.repositoryId ?? 'account';
    const dateKey = options.periodStart.toISOString().slice(0, 10);
    return `analytics:${scopeUser}:${scopeRepo}:${options.periodType}:${dateKey}`;
  }

  /**
   * Prioritizes affected repositories over broad scheduled/account-level jobs.
   */
  computePriority(trigger: CalculationTriggerType, repositoryId?: string | null): number {
    if (repositoryId && (trigger === 'webhook' || trigger === 'sync_completed')) {
      return 1; // Highest priority for affected repositories
    }
    if (trigger === 'manual') {
      return 3;
    }
    return 5; // Scheduled / account-level
  }

  /**
   * Enqueues an idempotent analytics calculation job, preventing duplicates
   * when an active (QUEUED or PROCESSING) run already exists for the same scope+period.
   */
  async enqueueCalculation(
    options: EnqueueCalculationOptions,
  ): Promise<EnqueueCalculationResult> {
    const {
      userId = null,
      repositoryId = null,
      periodType,
      periodStart,
      periodEnd,
      trigger,
      correlationId,
    } = options;

    const jobId = this.buildJobId({ userId, repositoryId, periodType, periodStart });
    const priority = this.computePriority(trigger, repositoryId);

    // Prevent duplicate active calculation jobs
    const existingRun = await this.database.client.analyticsCalculationRun.findUnique({
      where: { jobId },
    });

    if (
      existingRun &&
      (existingRun.status === 'QUEUED' || existingRun.status === 'PROCESSING')
    ) {
      this.logger.info('Deduplicated active analytics calculation job', {
        jobId,
        status: existingRun.status,
        trigger,
      });
      return {
        jobId,
        runId: existingRun.id,
        enqueued: false,
        deduplicated: true,
        priority,
      };
    }

    const run = await this.database.client.analyticsCalculationRun.upsert({
      where: { jobId },
      update: {
        status: 'QUEUED',
        trigger,
        periodEnd,
        error: null,
        startedAt: null,
        completedAt: null,
      },
      create: {
        jobId,
        userId,
        repositoryId,
        periodType,
        periodStart,
        periodEnd,
        trigger,
        status: 'QUEUED',
      },
    });

    const queue = this.getQueue();
    await queue.add(
      'calculate-metrics',
      {
        runId: run.id,
        jobId,
        userId,
        repositoryId,
        periodType,
        periodStart: periodStart.toISOString(),
        periodEnd: periodEnd.toISOString(),
        trigger,
        correlationId,
      },
      {
        jobId,
        priority,
      },
    );

    this.logger.info('Enqueued analytics calculation job', {
      jobId,
      runId: run.id,
      repositoryId,
      trigger,
      priority,
    });

    return {
      jobId,
      runId: run.id,
      enqueued: true,
      deduplicated: false,
      priority,
    };
  }

  /**
   * Registers a recurring daily scheduled calculation job in BullMQ.
   */
  async scheduleRecurringDailyCalculation(cron = '0 1 * * *'): Promise<void> {
    const queue = this.getQueue();
    await queue.upsertJobScheduler(
      'analytics:scheduled:daily',
      { pattern: cron },
      {
        name: 'scheduled-daily-analytics',
        data: { trigger: 'scheduled', periodType: 'DAILY' },
        opts: { priority: 5 },
      },
    );
    this.logger.info('Scheduled recurring daily analytics calculation', { cron });
  }

  /**
   * Retrieves the calculation run status and any recorded failure.
   */
  async getRunStatus(jobId: string): Promise<any | null> {
    return this.database.client.analyticsCalculationRun.findUnique({
      where: { jobId },
    });
  }
}
