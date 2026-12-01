/**
 * Utilities for consistent UTC timestamp handling and reporting boundaries
 * across repository-level and account-level analytics.
 */

export function toUtcStartOfDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 0, 0, 0, 0));
}

export function toUtcEndOfDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 23, 59, 59, 999));
}

export function getUtcDailyPeriod(date: Date): { periodStart: Date; periodEnd: Date } {
  return {
    periodStart: toUtcStartOfDay(date),
    periodEnd: toUtcEndOfDay(date),
  };
}

/**
 * Returns the ISO week (Monday 00:00:00.000Z to Sunday 23:59:59.999Z) in UTC.
 */
export function getUtcWeeklyPeriod(date: Date): { periodStart: Date; periodEnd: Date } {
  const day = date.getUTCDay(); // 0 = Sun, 1 = Mon, ...
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + diffToMonday, 0, 0, 0, 0));
  const sunday = new Date(Date.UTC(monday.getUTCFullYear(), monday.getUTCMonth(), monday.getUTCDate() + 6, 23, 59, 59, 999));
  return { periodStart: monday, periodEnd: sunday };
}

export function normalizeUtcDateRange(from?: Date, to?: Date): { from?: Date; to?: Date } {
  return {
    from: from ? toUtcStartOfDay(from) : undefined,
    to: to ? toUtcEndOfDay(to) : undefined,
  };
}
