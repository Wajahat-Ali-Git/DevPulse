import { Injectable } from '@nestjs/common';
import { SnapshotPeriodType } from '@devpulse/database';
import { Logger } from '@devpulse/logger';
import { DatabaseService } from '../database.service';
import { AnalyticsService } from './analytics.service';

export interface CalculateSnapshotOptions {
  userId: string;
  repositoryId?: string | null;
  periodType: SnapshotPeriodType;
  periodStart: Date;
  periodEnd: Date;
}

export interface ListSnapshotsOptions {
  userId: string;
  repositoryId?: string | null;
  periodType?: SnapshotPeriodType;
  from?: Date;
  to?: Date;
}

@Injectable()
export class SnapshotService {
  private readonly logger = new Logger({ service: 'api', context: 'SnapshotService' });

  constructor(
    private readonly database: DatabaseService,
    private readonly analyticsService: AnalyticsService,
  ) {}

  /**
   * Calculates metrics for the given scope and reporting period, then upserts
   * the snapshot record. Supports both repository-level and account/user-level
   * (repositoryId = null) aggregation.
   */
  async calculateAndUpsertSnapshot(options: CalculateSnapshotOptions): Promise<any> {
    const {
      userId,
      repositoryId = null,
      periodType,
      periodStart,
      periodEnd,
    } = options;

    const granularity = periodType === 'WEEKLY' ? 'week' : 'day';
    const now = new Date();

    let payload: {
      totalCommits: number;
      totalPullRequests: number;
      mergedPullRequests: number;
      openPullRequests: number;
      closedPullRequests: number;
      mergeRate: number | null;
      averageTimeToMerge: number | null;
      totalReviews: number;
      approvedReviews: number;
      changesRequested: number;
      uniqueContributors: number;
    };

    if (repositoryId) {
      const repoAnalytics = await this.analyticsService.getRepositoryAnalytics({
        repositoryId,
        from: periodStart,
        to: periodEnd,
        granularity,
        bypassCache: true,
      });

      payload = {
        totalCommits: repoAnalytics.commits.total,
        totalPullRequests: repoAnalytics.pullRequests.total,
        mergedPullRequests: repoAnalytics.pullRequests.merged,
        openPullRequests: repoAnalytics.pullRequests.open,
        closedPullRequests: repoAnalytics.pullRequests.closed,
        mergeRate: repoAnalytics.pullRequests.mergeRatePercent,
        averageTimeToMerge: repoAnalytics.pullRequests.durations.avgSecondsToMerge,
        totalReviews: repoAnalytics.reviews.total,
        approvedReviews: repoAnalytics.reviews.approved,
        changesRequested: repoAnalytics.reviews.changesRequested,
        uniqueContributors: repoAnalytics.commits.uniqueContributors,
      };
    } else {
      const userAnalytics = await this.analyticsService.getUserAnalytics({
        userId,
        from: periodStart,
        to: periodEnd,
        bypassCache: true,
      });

      payload = {
        totalCommits: userAnalytics.commits.total,
        totalPullRequests: userAnalytics.pullRequests.total,
        mergedPullRequests: userAnalytics.pullRequests.merged,
        openPullRequests: userAnalytics.pullRequests.open,
        closedPullRequests: userAnalytics.pullRequests.closed,
        mergeRate: userAnalytics.pullRequests.mergeRatePercent,
        averageTimeToMerge: null,
        totalReviews: userAnalytics.reviews.total,
        approvedReviews: userAnalytics.reviews.approved,
        changesRequested: userAnalytics.reviews.changesRequested,
        uniqueContributors: userAnalytics.commits.total > 0 ? 1 : 0,
      };
    }

    // Use findFirst + update/create so nullable repositoryId works reliably across
    // all PostgreSQL versions without relying on NULLS NOT DISTINCT semantics.
    const existing = await this.database.client.metricSnapshot.findFirst({
      where: {
        userId,
        repositoryId,
        periodType,
        periodStart,
      },
    });

    let snapshot: any;
    if (existing) {
      snapshot = await this.database.client.metricSnapshot.update({
        where: { id: existing.id },
        data: {
          periodEnd,
          ...payload,
          calculatedAt: now,
        },
      });
    } else {
      snapshot = await this.database.client.metricSnapshot.create({
        data: {
          userId,
          repositoryId,
          periodType,
          periodStart,
          periodEnd,
          ...payload,
          calculatedAt: now,
        },
      });
    }

    this.logger.info('calculateAndUpsertSnapshot', {
      snapshotId: snapshot.id,
      userId,
      repositoryId,
      periodType,
      periodStart: periodStart.toISOString(),
      updatedExisting: Boolean(existing),
    });

    return snapshot;
  }

  /**
   * Lists preserved historical snapshots for a user or repository.
   */
  async getSnapshots(options: ListSnapshotsOptions): Promise<any[]> {
    const { userId, repositoryId, periodType, from, to } = options;

    const where: any = { userId };
    if (repositoryId !== undefined) where.repositoryId = repositoryId;
    if (periodType) where.periodType = periodType;
    if (from || to) {
      where.periodStart = {};
      if (from) where.periodStart.gte = from;
      if (to) where.periodStart.lte = to;
    }

    return this.database.client.metricSnapshot.findMany({
      where,
      orderBy: { periodStart: 'desc' },
    });
  }
}

