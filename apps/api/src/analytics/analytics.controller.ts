import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { SnapshotPeriodType } from '@devpulse/database';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AnalyticsService } from './analytics.service';
import {
  AnalyticsQueueService,
  CalculationTriggerType,
} from './analytics-queue.service';
import { Granularity } from '../metrics/commit-metrics.service';

@Controller('analytics')
export class AnalyticsController {
  constructor(
    private readonly analyticsService: AnalyticsService,
    private readonly analyticsQueue: AnalyticsQueueService,
  ) {}

  /**
   * GET /api/v1/analytics/overview
   * Aggregated overview across the authenticated user's connected GitHub repositories.
   */
  @Get('overview')
  async getOverview(
    @CurrentUser('sub') userId: string,
    @Query('workspaceId') workspaceId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.analyticsService.getUserOverview({
      userId,
      workspaceId,
      from: from ? new Date(from) : undefined,
      to: to ? new Date(to) : undefined,
    });
  }

  /**
   * GET /api/v1/analytics/activity
   * Daily or weekly activity trends across the authenticated user's connected repositories.
   */
  @Get('activity')
  async getActivity(
    @CurrentUser('sub') userId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('workspaceId') workspaceId?: string,
    @Query('granularity') granularity?: Granularity,
  ) {
    const end = to ? new Date(to) : new Date();
    const start = from
      ? new Date(from)
      : new Date(end.getTime() - 30 * 24 * 60 * 60 * 1000);

    return this.analyticsService.getUserActivity({
      userId,
      workspaceId,
      from: start,
      to: end,
      granularity,
    });
  }

  /**
   * GET /api/v1/analytics/contributions
   * Per-repository contribution breakdown across the authenticated user's connected repositories.
   */
  @Get('contributions')
  async getContributions(
    @CurrentUser('sub') userId: string,
    @Query('workspaceId') workspaceId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const data = await this.analyticsService.getUserContributions({
      userId,
      workspaceId,
      from: from ? new Date(from) : undefined,
      to: to ? new Date(to) : undefined,
    });
    return { data };
  }

  /**
   * GET /api/v1/analytics/repositories/:repositoryId
   * Returns aggregated commit, pull request, and review analytics for a repository.
   */
  @Get('repositories/:repositoryId')
  async getRepositoryAnalytics(
    @Param('repositoryId') repositoryId: string,
    @CurrentUser('sub') userId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('granularity') granularity?: Granularity,
    @Query('bypassCache') bypassCache?: string,
  ) {
    await this.analyticsService.verifyRepositoryOwnership(repositoryId, userId);
    return this.analyticsService.getRepositoryAnalytics({
      repositoryId,
      from: from ? new Date(from) : undefined,
      to: to ? new Date(to) : undefined,
      granularity,
      bypassCache: bypassCache === 'true',
    });
  }

  /**
   * GET /api/v1/analytics/repositories/:repositoryId/activity
   * Returns daily or weekly commit, PR, and review trends for a repository.
   */
  @Get('repositories/:repositoryId/activity')
  async getRepositoryActivity(
    @Param('repositoryId') repositoryId: string,
    @CurrentUser('sub') userId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('granularity') granularity?: Granularity,
  ) {
    await this.analyticsService.verifyRepositoryOwnership(repositoryId, userId);
    const end = to ? new Date(to) : new Date();
    const start = from
      ? new Date(from)
      : new Date(end.getTime() - 30 * 24 * 60 * 60 * 1000);

    return this.analyticsService.getRepositoryActivity({
      repositoryId,
      from: start,
      to: end,
      granularity,
    });
  }

  /**
   * GET /api/v1/analytics/repositories/:repositoryId/contributors
   * Returns commit contributors and reviewers for a repository.
   */
  @Get('repositories/:repositoryId/contributors')
  async getRepositoryContributors(
    @Param('repositoryId') repositoryId: string,
    @CurrentUser('sub') userId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    await this.analyticsService.verifyRepositoryOwnership(repositoryId, userId);
    return this.analyticsService.getRepositoryContributors({
      repositoryId,
      from: from ? new Date(from) : undefined,
      to: to ? new Date(to) : undefined,
    });
  }

  /**
   * GET /analytics/users/:userId
   * Returns aggregated commit, pull request, and review analytics for a user.
   */
  @Get('users/:userId')
  async getUserAnalytics(
    @Param('userId') userId: string,
    @Query('workspaceId') workspaceId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('bypassCache') bypassCache?: string,
  ) {
    return this.analyticsService.getUserAnalytics({
      userId,
      workspaceId,
      from: from ? new Date(from) : undefined,
      to: to ? new Date(to) : undefined,
      bypassCache: bypassCache === 'true',
    });
  }

  /**
   * POST /analytics/calculations/trigger
   * Manually or administratively triggers an asynchronous BullMQ calculation job.
   */
  @Post('calculations/trigger')
  async triggerCalculation(
    @Body()
    body: {
      userId?: string | null;
      repositoryId?: string | null;
      periodType: SnapshotPeriodType;
      periodStart: string;
      periodEnd: string;
      trigger?: CalculationTriggerType;
    },
  ) {
    return this.analyticsQueue.enqueueCalculation({
      userId: body.userId ?? null,
      repositoryId: body.repositoryId ?? null,
      periodType: body.periodType,
      periodStart: new Date(body.periodStart),
      periodEnd: new Date(body.periodEnd),
      trigger: body.trigger ?? 'manual',
    });
  }

  /**
   * GET /analytics/calculations/:jobId
   * Returns calculation run status and failure details.
   */
  @Get('calculations/:jobId')
  async getCalculationStatus(@Param('jobId') jobId: string) {
    return this.analyticsQueue.getRunStatus(jobId);
  }
}
