import { Controller, Get, Param, Query } from '@nestjs/common';
import { AnalyticsService } from './analytics.service';
import { Granularity } from '../metrics/commit-metrics.service';

@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  /**
   * GET /analytics/repositories/:repositoryId
   * Returns aggregated commit, pull request, and review analytics for a repository.
   */
  @Get('repositories/:repositoryId')
  async getRepositoryAnalytics(
    @Param('repositoryId') repositoryId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('granularity') granularity?: Granularity,
    @Query('bypassCache') bypassCache?: string,
  ) {
    return this.analyticsService.getRepositoryAnalytics({
      repositoryId,
      from: from ? new Date(from) : undefined,
      to: to ? new Date(to) : undefined,
      granularity,
      bypassCache: bypassCache === 'true',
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
}
