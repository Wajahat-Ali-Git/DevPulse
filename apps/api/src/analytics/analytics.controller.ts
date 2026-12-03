import { Body, Controller, ForbiddenException, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { SnapshotPeriodType } from '@devpulse/database';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AnalyticsService } from './analytics.service';
import {
  AnalyticsQueueService,
  CalculationTriggerType,
} from './analytics-queue.service';
import {
  AnalyticsQueryDto,
  parseAndValidateAnalyticsQuery,
} from './dto/analytics-query.dto';
import { AnalyticsRateLimitGuard } from './guards/analytics-rate-limit.guard';

@Controller('analytics')
@UseGuards(AnalyticsRateLimitGuard)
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
    @Query() query: AnalyticsQueryDto,
  ) {
    const { workspaceId, from, to } = parseAndValidateAnalyticsQuery(query);
    return this.analyticsService.getUserOverview({
      userId,
      workspaceId,
      from,
      to,
    });
  }

  /**
   * GET /api/v1/analytics/activity
   * Daily or weekly activity trends across the authenticated user's connected repositories.
   */
  @Get('activity')
  async getActivity(
    @CurrentUser('sub') userId: string,
    @Query() query: AnalyticsQueryDto,
  ) {
    const { workspaceId, from, to, period } = parseAndValidateAnalyticsQuery(query);
    const end = to ?? new Date();
    const start = from ?? new Date(end.getTime() - 30 * 24 * 60 * 60 * 1000);

    return this.analyticsService.getUserActivity({
      userId,
      workspaceId,
      from: start,
      to: end,
      granularity: period,
    });
  }

  /**
   * GET /api/v1/analytics/contributions
   * Per-repository contribution breakdown across the authenticated user's connected repositories.
   */
  @Get('contributions')
  async getContributions(
    @CurrentUser('sub') userId: string,
    @Query() query: AnalyticsQueryDto,
  ) {
    const { workspaceId, from, to, page, limit } = parseAndValidateAnalyticsQuery(query);
    const all = await this.analyticsService.getUserContributions({
      userId,
      workspaceId,
      from,
      to,
    });

    const total = all.length;
    const startIndex = (page - 1) * limit;
    const data = all.slice(startIndex, startIndex + limit);

    return {
      data,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * GET /api/v1/analytics/repositories/:repositoryId
   * Returns aggregated commit, pull request, and review analytics for a repository.
   */
  @Get('repositories/:repositoryId')
  async getRepositoryAnalytics(
    @Param('repositoryId') repositoryId: string,
    @CurrentUser('sub') userId: string,
    @Query() query: AnalyticsQueryDto,
  ) {
    await this.analyticsService.verifyRepositoryOwnership(repositoryId, userId);
    const { from, to, period, bypassCache } = parseAndValidateAnalyticsQuery(query);
    return this.analyticsService.getRepositoryAnalytics({
      repositoryId,
      from,
      to,
      granularity: period,
      bypassCache,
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
    @Query() query: AnalyticsQueryDto,
  ) {
    await this.analyticsService.verifyRepositoryOwnership(repositoryId, userId);
    const { from, to, period } = parseAndValidateAnalyticsQuery(query);
    const end = to ?? new Date();
    const start = from ?? new Date(end.getTime() - 30 * 24 * 60 * 60 * 1000);

    return this.analyticsService.getRepositoryActivity({
      repositoryId,
      from: start,
      to: end,
      granularity: period,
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
    @Query() query: AnalyticsQueryDto,
  ) {
    await this.analyticsService.verifyRepositoryOwnership(repositoryId, userId);
    const { from, to } = parseAndValidateAnalyticsQuery(query);
    return this.analyticsService.getRepositoryContributors({
      repositoryId,
      from,
      to,
    });
  }

  /**
   * GET /analytics/users/:userId
   * Returns aggregated commit, pull request, and review analytics for the authenticated user.
   */
  @Get('users/:userId')
  async getUserAnalytics(
    @Param('userId') userId: string,
    @CurrentUser('sub') currentUserId: string,
    @Query('workspaceId') workspaceId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('bypassCache') bypassCache?: string,
  ) {
    if (userId !== currentUserId) {
      throw new ForbiddenException('You can only access your own analytics');
    }
    return this.analyticsService.getUserAnalytics({
      userId: currentUserId,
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
    @CurrentUser('sub') currentUserId: string,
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
    if (body.repositoryId) {
      await this.analyticsService.verifyRepositoryOwnership(body.repositoryId, currentUserId);
    }
    return this.analyticsQueue.enqueueCalculation({
      userId: currentUserId,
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
