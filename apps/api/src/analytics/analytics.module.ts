import { Module } from '@nestjs/common';
import { DatabaseService } from '../database.service';
import { MetricsModule } from '../metrics';
import { AnalyticsService } from './analytics.service';
import { AnalyticsController } from './analytics.controller';

@Module({
  imports: [MetricsModule],
  controllers: [AnalyticsController],
  providers: [DatabaseService, AnalyticsService],
  exports: [AnalyticsService],
})
export class AnalyticsModule {}
