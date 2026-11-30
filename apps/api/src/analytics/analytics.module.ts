import { Module } from '@nestjs/common';
import { DatabaseService } from '../database.service';
import { MetricsModule } from '../metrics';
import { AnalyticsService } from './analytics.service';
import { AnalyticsController } from './analytics.controller';
import { SnapshotService } from './snapshot.service';
import { SnapshotController } from './snapshot.controller';

@Module({
  imports: [MetricsModule],
  controllers: [AnalyticsController, SnapshotController],
  providers: [DatabaseService, AnalyticsService, SnapshotService],
  exports: [AnalyticsService, SnapshotService],
})
export class AnalyticsModule {}
