import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { SnapshotPeriodType } from '@devpulse/database';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AnalyticsService } from './analytics.service';
import { SnapshotService } from './snapshot.service';
import { AnalyticsRateLimitGuard } from './guards/analytics-rate-limit.guard';

@Controller('analytics/snapshots')
@UseGuards(AnalyticsRateLimitGuard)
export class SnapshotController {
  constructor(
    private readonly snapshotService: SnapshotService,
    private readonly analyticsService: AnalyticsService,
  ) {}

  /**
   * POST /analytics/snapshots/recalculate
   * Calculates and upserts a daily or weekly metric snapshot for the authenticated user.
   */
  @Post('recalculate')
  async recalculate(
    @CurrentUser('sub') currentUserId: string,
    @Body()
    body: {
      repositoryId?: string | null;
      periodType: SnapshotPeriodType;
      periodStart: string;
      periodEnd: string;
    },
  ) {
    if (body.repositoryId) {
      await this.analyticsService.verifyRepositoryOwnership(body.repositoryId, currentUserId);
    }
    return this.snapshotService.calculateAndUpsertSnapshot({
      userId: currentUserId,
      repositoryId: body.repositoryId ?? null,
      periodType: body.periodType,
      periodStart: new Date(body.periodStart),
      periodEnd: new Date(body.periodEnd),
    });
  }

  /**
   * GET /analytics/snapshots
   * Retrieves historical snapshots for the authenticated user.
   */
  @Get()
  async list(
    @CurrentUser('sub') currentUserId: string,
    @Query('repositoryId') repositoryId?: string,
    @Query('periodType') periodType?: SnapshotPeriodType,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    if (repositoryId && repositoryId !== 'null') {
      await this.analyticsService.verifyRepositoryOwnership(repositoryId, currentUserId);
    }
    const data = await this.snapshotService.getSnapshots({
      userId: currentUserId,
      repositoryId: repositoryId === 'null' ? null : repositoryId,
      periodType,
      from: from ? new Date(from) : undefined,
      to: to ? new Date(to) : undefined,
    });
    return { data };
  }
}
