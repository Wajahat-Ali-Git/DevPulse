import { Controller, Get, Query } from '@nestjs/common';
import { ReviewMetricsService } from './review-metrics.service';
import { Granularity } from './commit-metrics.service';

@Controller('metrics/reviews')
export class ReviewMetricsController {
  constructor(private readonly reviewMetrics: ReviewMetricsService) {}

  /**
   * GET /metrics/reviews/summary
   * Returns total, approved, changesRequested, commented, and dismissed counts.
   * Query params: repositoryId?, workspaceId?, from?, to?
   */
  @Get('summary')
  async getSummary(
    @Query('repositoryId') repositoryId?: string,
    @Query('workspaceId') workspaceId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.reviewMetrics.getCountSummary({
      repositoryId,
      workspaceId,
      from: from ? new Date(from) : undefined,
      to: to ? new Date(to) : undefined,
    });
  }

  /**
   * GET /metrics/reviews/reviewers
   * Returns unique reviewers with resolved/unresolved breakdown.
   * Query params: repositoryId?, workspaceId?, from?, to?
   */
  @Get('reviewers')
  async getReviewers(
    @Query('repositoryId') repositoryId?: string,
    @Query('workspaceId') workspaceId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.reviewMetrics.getUniqueReviewers({
      repositoryId,
      workspaceId,
      from: from ? new Date(from) : undefined,
      to: to ? new Date(to) : undefined,
    });
  }

  /**
   * GET /metrics/reviews/per-pr
   * Returns total reviews, total PRs, and average reviews per PR.
   * Query params: repositoryId?, workspaceId?, from?, to?
   */
  @Get('per-pr')
  async getPerPr(
    @Query('repositoryId') repositoryId?: string,
    @Query('workspaceId') workspaceId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.reviewMetrics.getReviewsPerPr({
      repositoryId,
      workspaceId,
      from: from ? new Date(from) : undefined,
      to: to ? new Date(to) : undefined,
    });
  }

  /**
   * GET /metrics/reviews/time-to-first-review
   * Returns average seconds from PR creation to first submitted review.
   * Query params: repositoryId?, workspaceId?, from?, to?
   */
  @Get('time-to-first-review')
  async getTimeToFirstReview(
    @Query('repositoryId') repositoryId?: string,
    @Query('workspaceId') workspaceId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.reviewMetrics.getAverageTimeToFirstReview({
      repositoryId,
      workspaceId,
      from: from ? new Date(from) : undefined,
      to: to ? new Date(to) : undefined,
    });
  }

  /**
   * GET /metrics/reviews/trend
   * Returns review activity counts bucketed by day or week.
   * Query params: repositoryId?, workspaceId?, from (required), to (required), granularity? (day|week)
   */
  @Get('trend')
  async getTrend(
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('repositoryId') repositoryId?: string,
    @Query('workspaceId') workspaceId?: string,
    @Query('granularity') granularity?: Granularity,
  ) {
    const data = await this.reviewMetrics.getReviewActivityTrend({
      repositoryId,
      workspaceId,
      from: new Date(from),
      to: new Date(to),
      granularity,
    });
    return { data };
  }
}
