import { Module } from '@nestjs/common';
import { DatabaseService } from '../database.service';
import { CommitMetricsService } from './commit-metrics.service';
import { CommitMetricsController } from './commit-metrics.controller';
import { PrMetricsService } from './pr-metrics.service';
import { PrMetricsController } from './pr-metrics.controller';
import { ReviewMetricsService } from './review-metrics.service';
import { ReviewMetricsController } from './review-metrics.controller';

@Module({
  controllers: [CommitMetricsController, PrMetricsController, ReviewMetricsController],
  providers: [DatabaseService, CommitMetricsService, PrMetricsService, ReviewMetricsService],
  exports: [CommitMetricsService, PrMetricsService, ReviewMetricsService],
})
export class MetricsModule {}
