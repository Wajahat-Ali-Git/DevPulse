import { Injectable, ForbiddenException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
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
import { AnalyticsOverviewResponseDto } from './dto/analytics-response.dto';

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

      // Read from persisted MetricSnapshot when exact reporting period matches
      if (from && to && this.database.client.metricSnapshot?.findFirst) {
        const periodType = granularity === 'week' ? 'WEEKLY' : 'DAILY';
        const snapshot = await this.database.client.metricSnapshot.findFirst({
          where: {
            repositoryId,
            periodType,
            periodStart: from,
            periodEnd: to,
          },
        });

        if (snapshot) {
          this.logger.info('getRepositoryAnalytics snapshot hit', {
            repositoryId,
            snapshotId: snapshot.id,
          });
          return {
            repositoryId,
            period: { from: from.toISOString(), to: to.toISOString() },
            commits: {
              total: snapshot.totalCommits,
              uniqueContributors: snapshot.uniqueContributors,
              trend: [],
            },
            pullRequests: {
              total: snapshot.totalPullRequests,
              open: snapshot.openPullRequests,
              closed: snapshot.closedPullRequests,
              merged: snapshot.mergedPullRequests,
              mergeRatePercent: snapshot.mergeRate,
              durations: {
                avgSecondsToMerge: snapshot.averageTimeToMerge,
                avgSecondsToClose: null,
              },
              createdTrend: [],
              mergedTrend: [],
            },
            reviews: {
              total: snapshot.totalReviews,
              approved: snapshot.approvedReviews,
              changesRequested: snapshot.changesRequested,
              commented: Math.max(0, snapshot.totalReviews - snapshot.approvedReviews - snapshot.changesRequested),
              dismissed: 0,
              totalIncludingDismissed: snapshot.totalReviews,
              perPr: {
                totalReviews: snapshot.totalReviews,
                totalPullRequests: snapshot.totalPullRequests,
                avgReviewsPerPr:
                  snapshot.totalPullRequests > 0
                    ? Math.round((snapshot.totalReviews / snapshot.totalPullRequests) * 100) / 100
                    : null,
              },
              durations: { avgSecondsToFirstReview: null },
              trend: [],
            },
            cached: true,
          };
        }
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

  // ---------------------------------------------------------------------------
  // User-level Overview across connected GitHub repositories
  // ---------------------------------------------------------------------------

  async getUserOverview(options: {
    userId: string;
    workspaceId?: string;
    from?: Date;
    to?: Date;
  }): Promise<AnalyticsOverviewResponseDto> {
    const { userId, workspaceId, from, to } = options;

    const wsFilter = workspaceId ? Prisma.sql`AND r.workspace_id = ${workspaceId}` : Prisma.empty;
    const cFrom = from ? Prisma.sql`AND c.author_date >= ${from}` : Prisma.empty;
    const cTo = to ? Prisma.sql`AND c.author_date <= ${to}` : Prisma.empty;
    const prFrom = from ? Prisma.sql`AND pr.github_created_at >= ${from}` : Prisma.empty;
    const prTo = to ? Prisma.sql`AND pr.github_created_at <= ${to}` : Prisma.empty;
    const revFrom = from ? Prisma.sql`AND rev.submitted_at >= ${from}` : Prisma.empty;
    const revTo = to ? Prisma.sql`AND rev.submitted_at <= ${to}` : Prisma.empty;

    const [repoRows, commitRows, prRows, reviewRows] = await Promise.all([
      this.database.client.$queryRaw<Array<{ total_repos: bigint }>>`
        SELECT COUNT(DISTINCT r.id)::bigint AS total_repos
        FROM repositories r
        INNER JOIN workspace_members wm ON wm.workspace_id = r.workspace_id
        WHERE wm.user_id = ${userId}
          ${wsFilter}
      `,
      this.database.client.$queryRaw<Array<{ total_commits: bigint; unique_contributors: bigint }>>`
        SELECT
          COUNT(c.id)::bigint AS total_commits,
          COUNT(DISTINCT COALESCE(c.author_user_id, c.author_email))::bigint AS unique_contributors
        FROM commits c
        INNER JOIN repositories r ON r.id = c.repository_id
        INNER JOIN workspace_members wm ON wm.workspace_id = r.workspace_id
        WHERE wm.user_id = ${userId}
          ${wsFilter}
          ${cFrom}
          ${cTo}
      `,
      this.database.client.$queryRaw<RawStateCountRow[]>`
        SELECT pr.state::text AS state, COUNT(*)::bigint AS count
        FROM pull_requests pr
        INNER JOIN repositories r ON r.id = pr.repository_id
        INNER JOIN workspace_members wm ON wm.workspace_id = r.workspace_id
        WHERE wm.user_id = ${userId}
          ${wsFilter}
          ${prFrom}
          ${prTo}
        GROUP BY pr.state
      `,
      this.database.client.$queryRaw<RawStateCountRow[]>`
        SELECT rev.state::text AS state, COUNT(*)::bigint AS count
        FROM reviews rev
        INNER JOIN pull_requests pr ON pr.id = rev.pull_request_id
        INNER JOIN repositories r ON r.id = pr.repository_id
        INNER JOIN workspace_members wm ON wm.workspace_id = r.workspace_id
        WHERE wm.user_id = ${userId}
          AND rev.submitted_at IS NOT NULL
          AND rev.state != 'PENDING'
          ${wsFilter}
          ${revFrom}
          ${revTo}
        GROUP BY rev.state
      `,
    ]);

    const totalRepositories = Number(repoRows[0]?.total_repos ?? 0);
    const totalCommits = Number(commitRows[0]?.total_commits ?? 0);
    const uniqueContributors = Number(commitRows[0]?.unique_contributors ?? 0);

    const prCounts: Record<string, number> = {};
    for (const row of prRows) prCounts[row.state] = Number(row.count);
    const open = prCounts['OPEN'] ?? 0;
    const closed = prCounts['CLOSED'] ?? 0;
    const merged = prCounts['MERGED'] ?? 0;
    const prTotal = open + closed + merged;
    const eligibleClosed = closed + merged;
    const mergeRatePercent =
      eligibleClosed > 0 ? Math.round((merged / eligibleClosed) * 10000) / 100 : null;

    const revCounts: Record<string, number> = {};
    for (const row of reviewRows) revCounts[row.state] = Number(row.count);
    const approved = revCounts['APPROVED'] ?? 0;
    const changesRequested = revCounts['CHANGES_REQUESTED'] ?? 0;
    const commented = revCounts['COMMENTED'] ?? 0;
    const dismissed = revCounts['DISMISSED'] ?? 0;

    const totalReviews = approved + changesRequested + commented;
    const lastCalculatedAt = new Date().toISOString();

    return {
      userId,
      summary: {
        totalRepositories,
        totalCommits,
        uniqueContributors,
        totalPullRequests: prTotal,
        totalReviews,
        mergeRatePercent,
      },
      activity: {
        totalCommits,
        uniqueContributors,
      },
      pullRequests: { total: prTotal, open, closed, merged, mergeRatePercent },
      reviews: {
        total: totalReviews,
        approved,
        changesRequested,
        commented,
        dismissed,
      },
      repositories: {
        total: totalRepositories,
      },
      lastCalculatedAt,
      metadata: {
        period: {
          from: from ? from.toISOString() : null,
          to: to ? to.toISOString() : null,
        },
        dataFreshness: {
          lastCalculatedAt,
          status: 'fresh',
        },
      },
    };
  }

  // ---------------------------------------------------------------------------
  // User-level Activity Trends (daily or weekly)
  // ---------------------------------------------------------------------------

  async getUserActivity(options: {
    userId: string;
    workspaceId?: string;
    from: Date;
    to: Date;
    granularity?: Granularity;
  }): Promise<{
    granularity: Granularity;
    commits: CommitCountByDate[];
    pullRequestsCreated: PrCountByDate[];
    pullRequestsMerged: PrCountByDate[];
    reviews: ReviewCountByDate[];
  }> {
    const { userId, workspaceId, from, to, granularity = 'day' } = options;
    const truncUnit = granularity === 'week' ? Prisma.sql`'week'` : Prisma.sql`'day'`;
    const wsFilter = workspaceId ? Prisma.sql`AND r.workspace_id = ${workspaceId}` : Prisma.empty;

    const [commitRows, prCreatedRows, prMergedRows, reviewRows] = await Promise.all([
      this.database.client.$queryRaw<Array<{ period: Date; count: bigint }>>`
        SELECT DATE_TRUNC(${truncUnit}, c.author_date) AS period, COUNT(*)::bigint AS count
        FROM commits c
        INNER JOIN repositories r ON r.id = c.repository_id
        INNER JOIN workspace_members wm ON wm.workspace_id = r.workspace_id
        WHERE wm.user_id = ${userId}
          AND c.author_date BETWEEN ${from} AND ${to}
          ${wsFilter}
        GROUP BY 1
        ORDER BY 1
      `,
      this.database.client.$queryRaw<Array<{ period: Date; count: bigint }>>`
        SELECT DATE_TRUNC(${truncUnit}, pr.github_created_at) AS period, COUNT(*)::bigint AS count
        FROM pull_requests pr
        INNER JOIN repositories r ON r.id = pr.repository_id
        INNER JOIN workspace_members wm ON wm.workspace_id = r.workspace_id
        WHERE wm.user_id = ${userId}
          AND pr.github_created_at BETWEEN ${from} AND ${to}
          ${wsFilter}
        GROUP BY 1
        ORDER BY 1
      `,
      this.database.client.$queryRaw<Array<{ period: Date; count: bigint }>>`
        SELECT DATE_TRUNC(${truncUnit}, pr.merged_at) AS period, COUNT(*)::bigint AS count
        FROM pull_requests pr
        INNER JOIN repositories r ON r.id = pr.repository_id
        INNER JOIN workspace_members wm ON wm.workspace_id = r.workspace_id
        WHERE wm.user_id = ${userId}
          AND pr.state = 'MERGED'
          AND pr.merged_at IS NOT NULL
          AND pr.merged_at BETWEEN ${from} AND ${to}
          ${wsFilter}
        GROUP BY 1
        ORDER BY 1
      `,
      this.database.client.$queryRaw<Array<{ period: Date; count: bigint }>>`
        SELECT DATE_TRUNC(${truncUnit}, rev.submitted_at) AS period, COUNT(*)::bigint AS count
        FROM reviews rev
        INNER JOIN pull_requests pr ON pr.id = rev.pull_request_id
        INNER JOIN repositories r ON r.id = pr.repository_id
        INNER JOIN workspace_members wm ON wm.workspace_id = r.workspace_id
        WHERE wm.user_id = ${userId}
          AND rev.submitted_at IS NOT NULL
          AND rev.state != 'PENDING'
          AND rev.submitted_at BETWEEN ${from} AND ${to}
          ${wsFilter}
        GROUP BY 1
        ORDER BY 1
      `,
    ]);

    const mapRows = (rows: Array<{ period: Date; count: bigint }>) =>
      rows.map((r) => ({ date: r.period.toISOString().slice(0, 10), count: Number(r.count) }));

    return {
      granularity,
      commits: mapRows(commitRows),
      pullRequestsCreated: mapRows(prCreatedRows),
      pullRequestsMerged: mapRows(prMergedRows),
      reviews: mapRows(reviewRows),
    };
  }

  // ---------------------------------------------------------------------------
  // User-level Contributions per connected repository
  // ---------------------------------------------------------------------------

  async getUserContributions(options: {
    userId: string;
    workspaceId?: string;
    from?: Date;
    to?: Date;
  }): Promise<
    Array<{
      repositoryId: string;
      fullName: string;
      commits: number;
      pullRequests: number;
      reviews: number;
    }>
  > {
    const { userId, workspaceId, from, to } = options;
    const wsFilter = workspaceId ? Prisma.sql`AND r.workspace_id = ${workspaceId}` : Prisma.empty;
    const cFrom = from ? Prisma.sql`AND c.author_date >= ${from}` : Prisma.empty;
    const cTo = to ? Prisma.sql`AND c.author_date <= ${to}` : Prisma.empty;
    const prFrom = from ? Prisma.sql`AND pr.github_created_at >= ${from}` : Prisma.empty;
    const prTo = to ? Prisma.sql`AND pr.github_created_at <= ${to}` : Prisma.empty;
    const revFrom = from ? Prisma.sql`AND rev.submitted_at >= ${from}` : Prisma.empty;
    const revTo = to ? Prisma.sql`AND rev.submitted_at <= ${to}` : Prisma.empty;

    const rows = await this.database.client.$queryRaw<
      Array<{
        repository_id: string;
        full_name: string;
        commits: bigint;
        pull_requests: bigint;
        reviews: bigint;
      }>
    >`
      SELECT
        r.id AS repository_id,
        r.full_name,
        COUNT(DISTINCT c.id)::bigint AS commits,
        COUNT(DISTINCT pr.id)::bigint AS pull_requests,
        COUNT(DISTINCT rev.id)::bigint AS reviews
      FROM repositories r
      INNER JOIN workspace_members wm ON wm.workspace_id = r.workspace_id
      LEFT JOIN commits c
        ON c.repository_id = r.id
        ${cFrom}
        ${cTo}
      LEFT JOIN pull_requests pr
        ON pr.repository_id = r.id
        ${prFrom}
        ${prTo}
      LEFT JOIN reviews rev
        ON rev.pull_request_id = pr.id
        AND rev.submitted_at IS NOT NULL
        AND rev.state != 'PENDING'
        ${revFrom}
        ${revTo}
      WHERE wm.user_id = ${userId}
        ${wsFilter}
      GROUP BY r.id, r.full_name
      ORDER BY commits DESC, pull_requests DESC
    `;

    return rows.map((r) => ({
      repositoryId: r.repository_id,
      fullName: r.full_name,
      commits: Number(r.commits),
      pullRequests: Number(r.pull_requests),
      reviews: Number(r.reviews),
    }));
  }

  // ---------------------------------------------------------------------------
  // Repository Ownership Verification
  // ---------------------------------------------------------------------------

  async verifyRepositoryOwnership(repositoryId: string, userId: string): Promise<void> {
    const repo = await this.database.client.repository.findUnique({
      where: { id: repositoryId },
      select: { id: true, workspaceId: true },
    });

    if (!repo) {
      throw new NotFoundException(`Repository "${repositoryId}" not found`);
    }

    const membership = await this.database.client.workspaceMember.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId: repo.workspaceId,
          userId,
        },
      },
      select: { id: true },
    });

    if (!membership) {
      throw new ForbiddenException('You do not have access to this repository');
    }
  }

  // ---------------------------------------------------------------------------
  // Repository-level Activity Trends (daily or weekly)
  // ---------------------------------------------------------------------------

  async getRepositoryActivity(options: {
    repositoryId: string;
    from: Date;
    to: Date;
    granularity?: Granularity;
  }): Promise<{
    repositoryId: string;
    granularity: Granularity;
    commits: CommitCountByDate[];
    pullRequestsCreated: PrCountByDate[];
    pullRequestsMerged: PrCountByDate[];
    reviews: ReviewCountByDate[];
  }> {
    const { repositoryId, from, to, granularity = 'day' } = options;

    const [commits, pullRequestsCreated, pullRequestsMerged, reviews] = await Promise.all([
      granularity === 'week'
        ? this.commitMetrics.getWeeklyCommitCounts({ repositoryId, from, to })
        : this.commitMetrics.getDailyCommitCounts({ repositoryId, from, to }),
      this.prMetrics.getPrsCreatedOverTime({ repositoryId, from, to, granularity }),
      this.prMetrics.getPrsMergedOverTime({ repositoryId, from, to, granularity }),
      this.reviewMetrics.getReviewActivityTrend({ repositoryId, from, to, granularity }),
    ]);

    return {
      repositoryId,
      granularity,
      commits,
      pullRequestsCreated,
      pullRequestsMerged,
      reviews,
    };
  }

  // ---------------------------------------------------------------------------
  // Repository-level Contributors
  // ---------------------------------------------------------------------------

  async getRepositoryContributors(options: {
    repositoryId: string;
    from?: Date;
    to?: Date;
  }) {
    const { repositoryId, from, to } = options;

    const [commitContributors, reviewers] = await Promise.all([
      this.commitMetrics.getUniqueContributors({ repositoryId, from, to }),
      this.reviewMetrics.getUniqueReviewers({ repositoryId, from, to }),
    ]);

    return {
      repositoryId,
      commitContributors,
      reviewers,
    };
  }

  /**
   * Ensures repository analytics are available and not stale beyond maxStaleHours.
   */
  async assertAnalyticsFresh(repositoryId: string, maxStaleHours = 24): Promise<void> {
    const repo = await this.database.client.repository.findUnique({
      where: { id: repositoryId },
      select: { id: true, lastSyncedAt: true },
    });

    if (!repo) {
      throw new NotFoundException(`Repository "${repositoryId}" not found`);
    }

    if (!repo.lastSyncedAt) {
      throw new ServiceUnavailableException(
        `Analytics for repository "${repositoryId}" are not yet available; initial sync has not completed.`,
      );
    }

    const ageMs = Date.now() - repo.lastSyncedAt.getTime();
    if (ageMs > maxStaleHours * 60 * 60 * 1000) {
      throw new ServiceUnavailableException(
        `Analytics for repository "${repositoryId}" are stale (last synced ${repo.lastSyncedAt.toISOString()}). Please trigger a sync or recalculation.`,
      );
    }
  }
}
