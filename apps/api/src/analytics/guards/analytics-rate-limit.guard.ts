import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

/**
 * Per-user sliding/fixed-window rate limiter for analytics endpoints.
 * Defaults to 60 requests per 60 seconds per authenticated user.
 */
@Injectable()
export class AnalyticsRateLimitGuard implements CanActivate {
  private readonly buckets = new Map<string, RateLimitBucket>();
  private readonly maxRequests = 60;
  private readonly windowMs = 60_000;

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const key: string = req.user?.sub ?? req.ip ?? 'anonymous';
    const now = Date.now();

    const existing = this.buckets.get(key);
    if (!existing || now >= existing.resetAt) {
      this.buckets.set(key, { count: 1, resetAt: now + this.windowMs });
      return true;
    }

    if (existing.count >= this.maxRequests) {
      throw new HttpException(
        'Analytics API rate limit exceeded. Please try again shortly.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    existing.count += 1;
    return true;
  }

  reset(): void {
    this.buckets.clear();
  }
}
