import { Injectable } from '@nestjs/common';
import { Prisma } from '@devpulse/database';
import { Logger } from '@devpulse/logger';
import { DatabaseService } from '../database.service';
import {
  CommitMetricsService,
  Granularity,
  CommitCountByDate,
} from '../metrics/commit-metrics.service';
import {
  PrMetricsService,
  PrCountSummary,
  PrDurationMetrics,
  PrCountByDate,
} from '../metrics/pr-metrics.service';
import {
  ReviewMetricsService,
  ReviewCountSummary,
  ReviewsPerPrSummary,
  ReviewDurationMetrics,
  ReviewCountByDate,
} from '../metrics/review-metrics.service';

// ---------------------------------------------------------------------------
// Output types
// ---------------------------------------------------------------------------

export interface DateRangeFilter {
  from?: Date;
  to?: Date;
}

export interface RepositoryAnalyticsResult {
  repositoryId: string;
  period: { from: string | null; to: string | null };
  commits: {
    total: number;
    uniqueContributors: number;
    trend: CommitCountByDate[];
  };
  pullRequests: PrCountSummary & {
    durations: PrDurationMetrics;
    createdTrend: PrCountByDate[];
    mergedTrend: PrCountByDate[];
  };
  reviews: ReviewCountSummary & {
    perPr: ReviewsPerPrSummary;
    durations: ReviewDurationMetrics;
    trend: ReviewCountByDate[];
  };
  cached: boolean;
}

export interface UserAnalyticsResult {
  userId: string;
  workspaceId: string | null;
  period: { from: string | null; to: string | null };
  commits: {
    total: number;
    repositoriesContributed: number;
  };
  pullRequests: {
    total: number;
    open: number;
    closed: number;
    merged: number;
    mergeRatePercent: number | null;
  };
  reviews: {
    total: number;
    approved: number;
    changesRequested: number;
    commented: number;
    dismissed: number;
  };
  cached: boolean;
}

// ---------------------------------------------------------------------------
// Raw query row types for user-level aggregation
// ---------------------------------------------------------------------------

interface RawUserCommitRow {
  total_commits: bigint;
  repo_count: bigint;
}

interface RawStateCountRow {
  state: string;
  count: bigint;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const DEFAULT_LIVE_TTL_MS = 60 * 1000; // 1 minute for ranges including today
const HISTORICAL_TTL_MS = 60 * 60 * 1000; // 1 hour for immutable past ranges

@Injectable()
export class AnalyticsService {
  private readonly logger = new Logger({ service: 'api', context: 'AnalyticsService' });
  private readonly cache = new Map<string, CacheEntry<any>>();

  constructor(
    private readonly database: DatabaseService,
    private readonly commitMetrics: CommitMetricsService,
    private readonly prMetrics: PrMetricsService,
    private readonly reviewMetrics: ReviewMetricsService,
  ) {}

  // ---------------------------------------------------------------------------
  // Cache helpers (avoids recalculating immutable historical ranges)
  // ---------------------------------------------------------------------------

  private isHistoricalRange(to?: Date): boolean {
    if (!to) return false;
    const startOfToday = new Date();
    startOfToday.setUTCHours(0, 0, 0, 0);
    return to.getTime() < startOfToday.getTime();
  }

  private getCached<T>(key: string): T | null {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.cache.delete(key);
      return null;
    }
    return entry.value;
  }

  private setCached<T>(key: string, value: T, to?: Date): void {
    const ttl = this.isHistoricalRange(to) ? HISTORICAL_TTL_MS : DEFAULT_LIVE_TTL_MS;
    this.cache.set(key, { value, expiresAt: Date.now() + ttl });
  }

  clearCache(): void {
    this.cache.clear();
  }

  // ---------------------------------------------------------------------------
  // Repository-level aggregation
  // ---------------------------------------------------------------------------

  async getRepositoryAnalytics(options: {
    repositoryId: string;
    from?: Date;
    to?: Date;
    granularity?: Granularity;
    bypassCache?: boolean;
  }): Promise<RepositoryAnalyticsResult> {
    const { repositoryId, from, to, granularity = 'day', bypassCache = false } = options;

    const cacheKey = `repo:${repositoryId}:${from?.toISOString() ?? 'all'}:${to?.toISOString() ?? 'now'}:${granularity}`;
    if (!bypassCache) {
      const hit = this.getCached<RepositoryAnalyticsResult>(cacheKey);
      if (hit) {
        this.logger.info('getRepositoryAnalytics cache hit', { repositoryId, cacheKey });
        return { ...hit, cached: true };
      }
    }

    const trendFrom = from ?? new Date(0);
    const trendTo = to ?? new Date();

    const [
      totalCommits,
      contributors,
      commitTrend,
      prSummary,
      prDurations,
      prCreatedTrend,
      prMergedTrend,
      reviewSummary,
      reviewsPerPr,
      reviewDurations,
      reviewTrend,
    ] = await Promise.all([
      this.commitMetrics.getTotalCommits({ repositoryId, from, to }),
      this.commitMetrics.getUniqueContributors({ repositoryId, from, to }),
      this.commitMetrics.getDailyCommitCounts({ repositoryId, from: trendFrom, to: trendTo }),
      this.prMetrics.getCountSummary({ repositoryId, from, to }),
      this.prMetrics.getDurationMetrics({ repositoryId, from, to }),
      this.prMetrics.getPrsCreatedOverTime({ repositoryId, from: trendFrom, to: trendTo, granularity }),
      this.prMetrics.getPrsMergedOverTime({ repositoryId, from: trendFrom, to: trendTo, granularity }),
      this.reviewMetrics.getCountSummary({ repositoryId, from, to }),
      this.reviewMetrics.getReviewsPerPr({ repositoryId, from, to }),
      this.reviewMetrics.getAverageTimeToFirstReview({ repositoryId, from, to }),
      this.reviewMetrics.getReviewActivityTrend({ repositoryId, from: trendFrom, to: trendTo, granularity }),
    ]);

    const result: RepositoryAnalyticsResult = {
      repositoryId,
      period: {
        from: from ? from.toISOString() : null,
        to: to ? to.toISOString() : null,
      },
      commits: {
        total: totalCommits,
        uniqueContributors: contributors.totalCount,
        trend: commitTrend,
      },
      pullRequests: {
        ...prSummary,
        durations: prDurations,
        createdTrend: prCreatedTrend,
        mergedTrend: prMergedTrend,
      },
      reviews: {
        ...reviewSummary,
        perPr: reviewsPerPr,
        durations: reviewDurations,
        trend: reviewTrend,
      },
      cached: false,
    };

    this.setCached(cacheKey, result, to);
    this.logger.info('getRepositoryAnalytics computed', { repositoryId, totalCommits, prTotal: prSummary.total });

    return result;
  }

  // ---------------------------------------------------------------------------
  // User-level aggregation
  // ---------------------------------------------------------------------------

  async getUserAnalytics(options: {
    userId: string;
    workspaceId?: string;
    from?: Date;
    to?: Date;
    bypassCache?: boolean;
  }): Promise<UserAnalyticsResult> {
    const { userId, workspaceId, from, to, bypassCache = false } = options;

    const cacheKey = `user:${userId}:${workspaceId ?? 'all'}:${from?.toISOString() ?? 'all'}:${to?.toISOString() ?? 'now'}`;
    if (!bypassCache) {
      const hit = this.getCached<UserAnalyticsResult>(cacheKey);
      if (hit) {
        this.logger.info('getUserAnalytics cache hit', { userId, cacheKey });
        return { ...hit, cached: true };
      }
    }

    const wsJoin = workspaceId
      ? Prisma.sql`INNER JOIN repositories r ON r.id = t.repository_id`
      : Prisma.empty;
    const wsFilter = workspaceId
      ? Prisma.sql`AND r.workspace_id = ${workspaceId}`
      : Prisma.empty;

    const commitFromFilter = from ? Prisma.sql`AND t.author_date >= ${from}` : Prisma.empty;
    const commitToFilter = to ? Prisma.sql`AND t.author_date <= ${to}` : Prisma.empty;

    const prFromFilter = from ? Prisma.sql`AND t.github_created_at >= ${from}` : Prisma.empty;
    const prToFilter = to ? Prisma.sql`AND t.github_created_at <= ${to}` : Prisma.empty;

    const revWsJoin = workspaceId
      ? Prisma.sql`INNER JOIN pull_requests pr ON pr.id = rev.pull_request_id INNER JOIN repositories r ON r.id = pr.repository_id`
      : Prisma.empty;
    const revFromFilter = from ? Prisma.sql`AND rev.submitted_at >= ${from}` : Prisma.empty;
    const revToFilter = to ? Prisma.sql`AND rev.submitted_at <= ${to}` : Prisma.empty;

    const [commitRows, prRows, reviewRows] = await Promise.all([
      this.database.client.$queryRaw<RawUserCommitRow[]>`
        SELECT
          COUNT(*)::bigint                 AS total_commits,
          COUNT(DISTINCT t.repository_id)::bigint AS repo_count
        FROM commits t
        ${wsJoin}
        WHERE t.author_user_id = ${userId}
          ${wsFilter}
          ${commitFromFilter}
          ${commitToFilter}
      `,
      this.database.client.$queryRaw<RawStateCountRow[]>`
        SELECT
          t.state::text AS state,
          COUNT(*)::bigint AS count
        FROM pull_requests t
        ${wsJoin}
        WHERE t.author_user_id = ${userId}
          ${wsFilter}
          ${prFromFilter}
          ${prToFilter}
        GROUP BY t.state
      `,
      this.database.client.$queryRaw<RawStateCountRow[]>`
        SELECT
          rev.state::text AS state,
          COUNT(*)::bigint AS count
        FROM reviews rev
        ${revWsJoin}
        WHERE rev.author_user_id = ${userId}
          AND rev.submitted_at IS NOT NULL
          AND rev.state != 'PENDING'
          ${wsFilter}
          ${revFromFilter}
          ${revToFilter}
        GROUP BY rev.state
      `,
    ]);

    const totalCommits = Number(commitRows[0]?.total_commits ?? 0);
    const repositoriesContributed = Number(commitRows[0]?.repo_count ?? 0);

    const prCounts: Record<string, number> = {};
    for (const row of prRows) prCounts[row.state] = Number(row.count);
    const prOpen = prCounts['OPEN'] ?? 0;
    const prClosed = prCounts['CLOSED'] ?? 0;
    const prMerged = prCounts['MERGED'] ?? 0;
    const prTotal = prOpen + prClosed + prMerged;
    const prEligibleClosed = prClosed + prMerged;
    const mergeRatePercent =
      prEligibleClosed > 0 ? Math.round((prMerged / prEligibleClosed) * 10000) / 100 : null;

    const revCounts: Record<string, number> = {};
    for (const row of reviewRows) revCounts[row.state] = Number(row.count);
    const revApproved = revCounts['APPROVED'] ?? 0;
    const revChangesRequested = revCounts['CHANGES_REQUESTED'] ?? 0;
    const revCommented = revCounts['COMMENTED'] ?? 0;
    const revDismissed = revCounts['DISMISSED'] ?? 0;
    const revTotal = revApproved + revChangesRequested + revCommented;

    const result: UserAnalyticsResult = {
      userId,
      workspaceId: workspaceId ?? null,
      period: {
        from: from ? from.toISOString() : null,
        to: to ? to.toISOString() : null,
      },
      commits: {
        total: totalCommits,
        repositoriesContributed,
      },
      pullRequests: {
        total: prTotal,
        open: prOpen,
        closed: prClosed,
        merged: prMerged,
        mergeRatePercent,
      },
      reviews: {
        total: revTotal,
        approved: revApproved,
        changesRequested: revChangesRequested,
        commented: revCommented,
        dismissed: revDismissed,
      },
      cached: false,
    };

    this.setCached(cacheKey, result, to);
    this.logger.info('getUserAnalytics computed', { userId, totalCommits, prTotal, revTotal });

    return result;
  }
}
