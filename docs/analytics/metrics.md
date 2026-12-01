# Repository Activity Metrics & Analytics

## Overview

DevPulse calculates engineering activity metrics directly from normalized PostgreSQL records (`commits`, `pull_requests`, `reviews`) rather than raw webhook payloads. All internal date filtering, bucketing, and snapshot periods use **UTC**.

> **Note:** Commit counts and activity metrics measure repository activity, not developer productivity or code quality.

---

## 1. Metric Definitions

### 1.1 Commit Metrics (`CommitMetricsService`)
- **Total Commits**: Count of deduplicated commit records (`UNIQUE(repository_id, sha)`) filtered by `repository_id` and `author_date` (UTC).
- **Daily / Weekly Counts**: `DATE_TRUNC('day' | 'week', author_date)` over the requested UTC range.
- **Unique Contributors**: Grouped by `(author_user_id, author_email)`. When `author_user_id` is `NULL` (unresolved GitHub identity), `author_email` is used as the fallback grouping key. Response includes `resolvedCount` and `unresolvedCount`.
- **Repository Contribution Distribution**: Commit counts grouped by `repository_id` and `full_name`, optionally filtered by `workspace_id` and date range.

### 1.2 Pull Request Metrics (`PrMetricsService`)
- **Total / Open / Closed / Merged**: Grouped by `PullRequestState` (`OPEN`, `CLOSED`, `MERGED`). Open PRs are excluded from closed/merged calculations, and closed-unmerged (`CLOSED`) PRs are distinguished from `MERGED` PRs.
- **Merge Rate (%)**:
  $$\text{Merge Rate} = \frac{\text{Merged PRs}}{\text{Closed PRs} + \text{Merged PRs}} \times 100$$
  Returns `null` when the denominator is `0` (missing/unavailable rather than `0%`).
- **Average Time to Merge**: `AVG(merged_at - github_created_at)` in seconds for `MERGED` PRs where `merged_at > github_created_at`. Returns `null` when no valid records exist.
- **Average Time to Close**: `AVG(closed_at - github_created_at)` in seconds for `CLOSED` and `MERGED` PRs where `closed_at > github_created_at`. Returns `null` when no valid records exist.
- **Created / Merged Over Time**: Bucketed by `day` or `week` using `github_created_at` and `merged_at` respectively.

### 1.3 Review Metrics (`ReviewMetricsService`)
- **Active Submitted Reviews**: `APPROVED + CHANGES_REQUESTED + COMMENTED` (excludes `PENDING` and `DISMISSED`).
- **Dismissed Reviews**: Tracked separately (`dismissed`) and included in `totalIncludingDismissed` for transparency.
- **Unique Reviewers**: Grouped by `(author_user_id, author_username)` with `author_username` fallback when `author_user_id` is `NULL`.
- **Reviews per PR**: `totalReviews / totalPullRequests` across PRs in scope (`null` when `0` PRs).
- **Average Time to First Review**: `AVG(MIN(submitted_at) - github_created_at)` in seconds for PRs with at least one non-`PENDING` review where `submitted_at > github_created_at`.

---

## 2. Historical Snapshots (`SnapshotService`)

- Stored in `metric_snapshots` (`MetricSnapshot` model) with `SnapshotPeriodType` (`DAILY`, `WEEKLY`).
- **Scope**: Supports both repository-level (`repository_id` set) and account-level (`repository_id = NULL`) snapshots.
- **Uniqueness & Upserts**: Enforced per `(user_id, repository_id, period_type, period_start)`. Recalculations update the existing period record in place without creating duplicates.

---

## 3. Asynchronous Calculation Triggers (`AnalyticsQueueService` & `AnalyticsWorker`)

- **Queue**: `analytics-calculations` (BullMQ).
- **Triggers**:
  - `webhook` / `sync_completed` (priority `1` — affected repositories prioritized)
  - `manual` (priority `3` — `POST /analytics/calculations/trigger`)
  - `scheduled` (priority `5` — recurring daily BullMQ job scheduler)
- **Deduplication**: Deterministic `jobId` (`analytics:{userId}:{repositoryId}:{periodType}:{date}`) prevents duplicate active (`QUEUED` / `PROCESSING`) jobs.
- **Run Tracking**: `analytics_calculation_runs` records `QUEUED`, `PROCESSING`, `COMPLETED`, and `FAILED` states along with error details.
