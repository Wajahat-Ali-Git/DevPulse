import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { SnapshotPeriodType } from '@devpulse/database';
import { SnapshotService } from './snapshot.service';

@Controller('analytics/snapshots')
export class SnapshotController {
  constructor(private readonly snapshotService: SnapshotService) {}

  /**
   * POST /analytics/snapshots/recalculate
   * Calculates and upserts a daily or weekly metric snapshot.
   */
  @Post('recalculate')
  async recalculate(
    @Body()
    body: {
      userId: string;
      repositoryId?: string | null;
      periodType: SnapshotPeriodType;
      periodStart: string;
      periodEnd: string;
    },
  ) {
    return this.snapshotService.calculateAndUpsertSnapshot({
      userId: body.userId,
      repositoryId: body.repositoryId ?? null,
      periodType: body.periodType,
      periodStart: new Date(body.periodStart),
      periodEnd: new Date(body.periodEnd),
    });
  }

  /**
   * GET /analytics/snapshots
   * Retrieves historical snapshots for a user/repository and period type.
   */
  @Get()
  async list(
    @Query('userId') userId: string,
    @Query('repositoryId') repositoryId?: string,
    @Query('periodType') periodType?: SnapshotPeriodType,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const data = await this.snapshotService.getSnapshots({
      userId,
      repositoryId: repositoryId === 'null' ? null : repositoryId,
      periodType,
      from: from ? new Date(from) : undefined,
      to: to ? new Date(to) : undefined,
    });
    return { data };
  }
}
