import { Injectable } from '@nestjs/common';
import { Prisma } from '@devpulse/database';
import { Logger } from '@devpulse/logger';
import { DatabaseService } from '../database.service';
import { Granularity } from './commit-metrics.service';

// ---------------------------------------------------------------------------
// Output types
// ---------------------------------------------------------------------------

export interface ReviewCountSummary {
  /** Active submitted reviews: approved + changesRequested + commented (excludes DISMISSED and PENDING) */
  total: number;
  approved: number;
  changesRequested: number;
  commented: number;
  dismissed: number;
  totalIncludingDismissed: number;
}

export interface ReviewerSummary {
  resolvedCount: number;
  unresolvedCount: number;
  totalCount: number;
  reviewers: Array<{
    authorUserId: string | null;
    authorUsername: string;
    reviewCount: number;
    isResolved: boolean;
  }>;
}

export interface ReviewsPerPrSummary {
  totalReviews: number;
  totalPullRequests: number;
  avgReviewsPerPr: number | null;
}

export interface ReviewDurationMetrics {
  /** Average seconds from pr.githubCreatedAt -> first submitted non-PENDING review */
  avgSecondsToFirstReview: number | null;
}

export interface ReviewCountByDate {
  date: string;
  count: number;
}

// ---------------------------------------------------------------------------
// Raw query row types
// ---------------------------------------------------------------------------

interface RawStateCountRow {
  state: string;
  count: bigint;
}

interface RawReviewerRow {
  author_user_id: string | null;
  author_username: string;
  review_count: bigint;
}

interface RawReviewsPerPrRow {
  total_reviews: bigint;
  total_prs: bigint;
}

interface RawDurationRow {
  avg_seconds: string | null;
}

interface RawDateCountRow {
  period: Date;
  count: bigint;
}

@Injectable()
export class ReviewMetricsService {
  private readonly logger = new Logger({ service: 'api', context: 'ReviewMetricsService' });

  constructor(private readonly database: DatabaseService) {}

  private buildFilters(options: {
    repositoryId?: string;
    workspaceId?: string;
    from?: Date;
    to?: Date;
  }) {
    const { repositoryId, workspaceId, from, to } = options;

    const repoFilter = repositoryId
      ? Prisma.sql`AND pr.repository_id = ${repositoryId}`
      : Prisma.empty;

    const wsFilter = workspaceId
      ? Prisma.sql`AND r.workspace_id = ${workspaceId}`
      : Prisma.empty;

    const fromFilter = from
      ? Prisma.sql`AND rev.submitted_at >= ${from}`
      : Prisma.empty;

    const toFilter = to
      ? Prisma.sql`AND rev.submitted_at <= ${to}`
      : Prisma.empty;

    const repoJoin = workspaceId
      ? Prisma.sql`INNER JOIN repositories r ON r.id = pr.repository_id`
      : Prisma.empty;

    return { repoFilter, wsFilter, fromFilter, toFilter, repoJoin };
  }

  // ---------------------------------------------------------------------------
  // Count summary (excludes PENDING; separates DISMISSED from active reviews)
  // ---------------------------------------------------------------------------

  async getCountSummary(options: {
    repositoryId?: string;
    workspaceId?: string;
    from?: Date;
    to?: Date;
  }): Promise<ReviewCountSummary> {
    const { repoFilter, wsFilter, fromFilter, toFilter, repoJoin } = this.buildFilters(options);

    const rows = await this.database.client.$queryRaw<RawStateCountRow[]>`
      SELECT
        rev.state::text AS state,
        COUNT(*)::bigint AS count
      FROM reviews rev
      INNER JOIN pull_requests pr ON pr.id = rev.pull_request_id
      ${repoJoin}
      WHERE rev.submitted_at IS NOT NULL
        AND rev.state != 'PENDING'
        ${repoFilter}
        ${wsFilter}
        ${fromFilter}
        ${toFilter}
      GROUP BY rev.state
    `;

    const countByState: Record<string, number> = {};
    for (const row of rows) {
      countByState[row.state] = Number(row.count);
    }

    const approved = countByState['APPROVED'] ?? 0;
    const changesRequested = countByState['CHANGES_REQUESTED'] ?? 0;
    const commented = countByState['COMMENTED'] ?? 0;
    const dismissed = countByState['DISMISSED'] ?? 0;
    const total = approved + changesRequested + commented;
    const totalIncludingDismissed = total + dismissed;

    this.logger.info('getCountSummary', {
      repositoryId: options.repositoryId,
      workspaceId: options.workspaceId,
      total,
      dismissed,
    });

    return {
      total,
      approved,
      changesRequested,
      commented,
      dismissed,
      totalIncludingDismissed,
    };
  }

  // ---------------------------------------------------------------------------
  // Unique reviewers (handles missing authorUserId via authorUsername fallback)
  // ---------------------------------------------------------------------------

  async getUniqueReviewers(options: {
    repositoryId?: string;
    workspaceId?: string;
    from?: Date;
    to?: Date;
  }): Promise<ReviewerSummary> {
    const { repoFilter, wsFilter, fromFilter, toFilter, repoJoin } = this.buildFilters(options);

    const rows = await this.database.client.$queryRaw<RawReviewerRow[]>`
      SELECT
        rev.author_user_id,
        rev.author_username,
        COUNT(*)::bigint AS review_count
      FROM reviews rev
      INNER JOIN pull_requests pr ON pr.id = rev.pull_request_id
      ${repoJoin}
      WHERE rev.submitted_at IS NOT NULL
        AND rev.state != 'PENDING'
        ${repoFilter}
        ${wsFilter}
        ${fromFilter}
        ${toFilter}
      GROUP BY rev.author_user_id, rev.author_username
      ORDER BY review_count DESC
    `;

    const reviewers = rows.map((r) => ({
      authorUserId: r.author_user_id ?? null,
      authorUsername: r.author_username,
      reviewCount: Number(r.review_count),
      isResolved: r.author_user_id !== null,
    }));

    const resolvedCount = reviewers.filter((r) => r.isResolved).length;
    const unresolvedCount = reviewers.length - resolvedCount;

    return {
      resolvedCount,
      unresolvedCount,
      totalCount: reviewers.length,
      reviewers,
    };
  }

  // ---------------------------------------------------------------------------
  // Reviews per pull request
  // ---------------------------------------------------------------------------

  async getReviewsPerPr(options: {
    repositoryId?: string;
    workspaceId?: string;
    from?: Date;
    to?: Date;
  }): Promise<ReviewsPerPrSummary> {
    const { repositoryId, workspaceId, from, to } = options;

    const repoFilter = repositoryId
      ? Prisma.sql`AND pr.repository_id = ${repositoryId}`
      : Prisma.empty;
    const wsFilter = workspaceId
      ? Prisma.sql`AND r.workspace_id = ${workspaceId}`
      : Prisma.empty;
    const fromFilter = from
      ? Prisma.sql`AND pr.github_created_at >= ${from}`
      : Prisma.empty;
    const toFilter = to
      ? Prisma.sql`AND pr.github_created_at <= ${to}`
      : Prisma.empty;
    const repoJoin = workspaceId
      ? Prisma.sql`INNER JOIN repositories r ON r.id = pr.repository_id`
      : Prisma.empty;

    const rows = await this.database.client.$queryRaw<RawReviewsPerPrRow[]>`
      SELECT
        COUNT(rev.id)::bigint        AS total_reviews,
        COUNT(DISTINCT pr.id)::bigint AS total_prs
      FROM pull_requests pr
      ${repoJoin}
      LEFT JOIN reviews rev
        ON rev.pull_request_id = pr.id
        AND rev.submitted_at IS NOT NULL
        AND rev.state != 'PENDING'
      WHERE 1 = 1
        ${repoFilter}
        ${wsFilter}
        ${fromFilter}
        ${toFilter}
    `;

    const totalReviews = Number(rows[0]?.total_reviews ?? 0);
    const totalPullRequests = Number(rows[0]?.total_prs ?? 0);
    const avgReviewsPerPr =
      totalPullRequests > 0
        ? Math.round((totalReviews / totalPullRequests) * 100) / 100
        : null;

    return { totalReviews, totalPullRequests, avgReviewsPerPr };
  }

  // ---------------------------------------------------------------------------
  // Average time to first review
  // ---------------------------------------------------------------------------

  async getAverageTimeToFirstReview(options: {
    repositoryId?: string;
    workspaceId?: string;
    from?: Date;
    to?: Date;
  }): Promise<ReviewDurationMetrics> {
    const { repositoryId, workspaceId, from, to } = options;

    const repoFilter = repositoryId
      ? Prisma.sql`AND pr.repository_id = ${repositoryId}`
      : Prisma.empty;
    const wsFilter = workspaceId
      ? Prisma.sql`AND r.workspace_id = ${workspaceId}`
      : Prisma.empty;
    const fromFilter = from
      ? Prisma.sql`AND pr.github_created_at >= ${from}`
      : Prisma.empty;
    const toFilter = to
      ? Prisma.sql`AND pr.github_created_at <= ${to}`
      : Prisma.empty;
    const repoJoin = workspaceId
      ? Prisma.sql`INNER JOIN repositories r ON r.id = pr.repository_id`
      : Prisma.empty;

    const rows = await this.database.client.$queryRaw<RawDurationRow[]>`
      SELECT
        AVG(EXTRACT(EPOCH FROM (first_rev.first_submitted_at - pr.github_created_at)))::text AS avg_seconds
      FROM pull_requests pr
      ${repoJoin}
      INNER JOIN (
        SELECT
          pull_request_id,
          MIN(submitted_at) AS first_submitted_at
        FROM reviews
        WHERE submitted_at IS NOT NULL
          AND state != 'PENDING'
        GROUP BY pull_request_id
      ) first_rev ON first_rev.pull_request_id = pr.id
      WHERE pr.github_created_at IS NOT NULL
        AND first_rev.first_submitted_at > pr.github_created_at
        ${repoFilter}
        ${wsFilter}
        ${fromFilter}
        ${toFilter}
    `;

    const avgSecondsToFirstReview =
      rows[0]?.avg_seconds != null ? Math.round(Number(rows[0].avg_seconds)) : null;

    this.logger.info('getAverageTimeToFirstReview', {
      repositoryId,
      avgSecondsToFirstReview,
    });

    return { avgSecondsToFirstReview };
  }

  // ---------------------------------------------------------------------------
  // Review activity trends (daily or weekly)
  // ---------------------------------------------------------------------------

  async getReviewActivityTrend(options: {
    repositoryId?: string;
    workspaceId?: string;
    from: Date;
    to: Date;
    granularity?: Granularity;
  }): Promise<ReviewCountByDate[]> {
    const { repositoryId, workspaceId, from, to, granularity = 'day' } = options;
    const truncUnit = granularity === 'week' ? Prisma.sql`'week'` : Prisma.sql`'day'`;

    const repoFilter = repositoryId
      ? Prisma.sql`AND pr.repository_id = ${repositoryId}`
      : Prisma.empty;
    const wsFilter = workspaceId
      ? Prisma.sql`AND r.workspace_id = ${workspaceId}`
      : Prisma.empty;
    const repoJoin = workspaceId
      ? Prisma.sql`INNER JOIN repositories r ON r.id = pr.repository_id`
      : Prisma.empty;

    const rows = await this.database.client.$queryRaw<RawDateCountRow[]>`
      SELECT
        DATE_TRUNC(${truncUnit}, rev.submitted_at) AS period,
        COUNT(*)::bigint                           AS count
      FROM reviews rev
      INNER JOIN pull_requests pr ON pr.id = rev.pull_request_id
      ${repoJoin}
      WHERE rev.submitted_at IS NOT NULL
        AND rev.state != 'PENDING'
        AND rev.submitted_at BETWEEN ${from} AND ${to}
        ${repoFilter}
        ${wsFilter}
      GROUP BY 1
      ORDER BY 1
    `;

    return rows.map((r) => ({
      date: r.period.toISOString().slice(0, 10),
      count: Number(r.count),
    }));
  }
}
