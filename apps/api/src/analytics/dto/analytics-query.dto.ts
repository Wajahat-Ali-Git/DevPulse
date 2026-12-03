import { BadRequestException } from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsISO8601, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { normalizeUtcDateRange } from '../utc-period.util';

export type ReportingPeriod = 'day' | 'week';

export class AnalyticsQueryDto {
  @IsOptional()
  @IsISO8601()
  from?: string;

  @IsOptional()
  @IsISO8601()
  to?: string;

  @IsOptional()
  @IsIn(['day', 'week'])
  period?: ReportingPeriod;

  @IsOptional()
  @IsIn(['day', 'week'])
  granularity?: ReportingPeriod;

  @IsOptional()
  @IsUUID()
  repositoryId?: string;

  @IsOptional()
  @IsUUID()
  workspaceId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  bypassCache?: boolean;
}

export interface ParsedAnalyticsQuery {
  from?: Date;
  to?: Date;
  period: ReportingPeriod;
  repositoryId?: string;
  workspaceId?: string;
  page: number;
  limit: number;
  bypassCache: boolean;
}

/**
 * Parses and validates analytics query parameters:
 * - Rejects invalid date ranges (from > to)
 * - Normalizes date boundaries to UTC start/end of day
 * - Enforces pagination bounds (page >= 1, 1 <= limit <= 100)
 */
export function parseAndValidateAnalyticsQuery(
  query: AnalyticsQueryDto,
): ParsedAnalyticsQuery {
  const rawFrom = query.from ? new Date(query.from) : undefined;
  const rawTo = query.to ? new Date(query.to) : undefined;

  if (rawFrom && Number.isNaN(rawFrom.getTime())) {
    throw new BadRequestException('Invalid "from" date');
  }
  if (rawTo && Number.isNaN(rawTo.getTime())) {
    throw new BadRequestException('Invalid "to" date');
  }

  const { from, to } = normalizeUtcDateRange(rawFrom, rawTo);

  if (from && to && from.getTime() > to.getTime()) {
    throw new BadRequestException('"from" date must be earlier than or equal to "to" date');
  }

  const page = Math.max(1, query.page ?? 1);
  const limit = Math.min(100, Math.max(1, query.limit ?? 20));
  const period: ReportingPeriod = query.period ?? query.granularity ?? 'day';

  return {
    from,
    to,
    period,
    repositoryId: query.repositoryId,
    workspaceId: query.workspaceId,
    page,
    limit,
    bypassCache: Boolean(query.bypassCache),
  };
}
