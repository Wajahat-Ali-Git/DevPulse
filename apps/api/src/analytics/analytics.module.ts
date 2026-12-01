import { Module } from '@nestjs/common';
import { DatabaseService } from '../database.service';
import { MetricsModule } from '../metrics';
import { AnalyticsService } from './analytics.service';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsQueueService } from './analytics-queue.service';
import { SnapshotService } from './snapshot.service';
import { SnapshotController } from './snapshot.controller';

@Module({
  imports: [MetricsModule],
  controllers: [AnalyticsController, SnapshotController],
  providers: [DatabaseService, AnalyticsService, AnalyticsQueueService, SnapshotService],
  exports: [AnalyticsService, AnalyticsQueueService, SnapshotService],
})
export class AnalyticsModule {}
