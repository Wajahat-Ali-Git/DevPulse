import { PrismaClient } from '@devpulse/database';
import Redis from 'ioredis';

/**
 * Creates an isolated PrismaClient pointing to the test database.
 */
export function createTestDatabase(
  databaseUrl = process.env.TEST_DATABASE_URL ??
    process.env.DATABASE_URL ??
    'postgresql://devpulse_test:devpulse_test_password@localhost:5433/devpulse_test',
): PrismaClient {
  return new PrismaClient({
    datasources: { db: { url: databaseUrl } },
  });
}

/**
 * Cleans all test data between test runs in foreign-key-safe order.
 */
export async function cleanTestDatabase(prisma: PrismaClient): Promise<void> {
  await prisma.$transaction([
    prisma.analyticsCalculationRun.deleteMany(),
    prisma.metricSnapshot.deleteMany(),
    prisma.webhookDelivery.deleteMany(),
    prisma.activityEvent.deleteMany(),
    prisma.review.deleteMany(),
    prisma.pullRequest.deleteMany(),
    prisma.commit.deleteMany(),
    prisma.syncRun.deleteMany(),
    prisma.repository.deleteMany(),
    prisma.workspaceMember.deleteMany(),
    prisma.workspace.deleteMany(),
    prisma.gitHubAccount.deleteMany(),
    prisma.refreshToken.deleteMany(),
    prisma.session.deleteMany(),
    prisma.user.deleteMany(),
  ]);
}

/**
 * Creates an isolated Redis client pointing to the test Redis instance.
 */
export function createTestRedis(
  redisUrl = process.env.TEST_REDIS_URL ??
    process.env.REDIS_URL ??
    'redis://localhost:6380',
): Redis {
  return new Redis(redisUrl, {
    maxRetriesPerRequest: null,
    lazyConnect: true,
  });
}

/**
 * Flushes all keys in the test Redis instance and closes the connection.
 */
export async function teardownTestRedis(redis: Redis): Promise<void> {
  try {
    await redis.flushdb();
  } finally {
    await redis.quit();
  }
}
