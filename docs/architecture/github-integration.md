# DevPulse Architecture Overview

## 1. High-Level GitHub Integration Architecture

```mermaid
flowchart LR
  GH["GitHub REST API & Webhooks"] -->|OAuth / REST| API["@devpulse/api (NestJS)"]
  GH -->|HMAC-SHA256 Webhooks| API
  API -->|Persist / Query| PG[("PostgreSQL (Prisma)")]
  API -->|Enqueue Jobs| RD[("Redis / BullMQ")]
  RD -->|Consume Jobs| WK["@devpulse/worker"]
  WK -->|Fetch Paginated Data| GH
  WK -->|Upsert Normalized Records| PG
```

---

## 2. API vs. Worker Responsibilities

### `@devpulse/api` (NestJS)
- **Authentication & Authorization**: GitHub OAuth flow, JWT issuance/verification (`JwtAuthGuard`), workspace/repository ownership checks, and per-user rate limiting (`AnalyticsRateLimitGuard`).
- **Webhook Ingestion**: Verifies `X-Hub-Signature-256` HMAC signatures, enforces `deliveryId` idempotency, persists `WebhookDelivery` (`RECEIVED`), and enqueues BullMQ jobs (`QUEUED`).
- **Sync & Analytics Triggers**: Exposes `/repositories`, `/webhooks`, `/metrics/*`, and `/analytics/*` endpoints; enqueues asynchronous sync and analytics calculation jobs.
- **Read Layer**: Serves aggregated metrics, snapshot-first analytics, and paginated contribution breakdowns.

### `@devpulse/worker` (Background Workers)
- **GitHub Synchronization**: Executes `repository-sync` jobs (repositories, commits, pull requests, reviews) with pagination and incremental checkpoints.
- **Webhook Processing**: Consumes `github-webhooks` jobs, routes events (`push`, `pull_request`, `pull_request_review`, `repository`), and updates delivery lifecycle states.
- **Analytics Calculation**: Consumes `analytics-calculations` jobs, computes daily/weekly `MetricSnapshot` records, and tracks `AnalyticsCalculationRun` status.

---

## 3. PostgreSQL Data Ownership

PostgreSQL (via `@devpulse/database` / Prisma) is the single source of truth for all normalized domain data:
- **Identity & Tenancy**: `User`, `Session`, `RefreshToken`, `GitHubAccount` (encrypted tokens), `Workspace`, `WorkspaceMember`.
- **GitHub Activity**:
  - `Repository` (`UNIQUE(github_id)`, `last_synced_at`, `last_commit_sync_at`, `last_pr_sync_at`).
  - `Commit` (`UNIQUE(repository_id, sha)`, composite indexes on `(repository_id, author_date)` and `(author_user_id, author_date)`).
  - `PullRequest` (`UNIQUE(repository_id, number)`, `state`: `OPEN | CLOSED | MERGED`, `is_merged`, `merged_at`, `closed_at`).
  - `Review` (`UNIQUE(github_id)`, `state`: `APPROVED | CHANGES_REQUESTED | COMMENTED | DISMISSED | PENDING`, `submitted_at`).
- **Reliability & Analytics**:
  - `WebhookDelivery` (`UNIQUE(delivery_id)`, `status`: `RECEIVED | QUEUED | PROCESSING | COMPLETED | FAILED | IGNORED`).
  - `MetricSnapshot` (`UNIQUE(user_id, repository_id, period_type, period_start)`).
  - `AnalyticsCalculationRun` (`UNIQUE(job_id)`, `status`: `QUEUED | PROCESSING | COMPLETED | FAILED`).

---

## 4. Redis and BullMQ Usage

Redis backs BullMQ queues with exponential backoff and deterministic job IDs to prevent duplicate work:
- `repository-sync`: Synchronizes user repositories, commits, and pull requests.
- `github-webhooks`: Processes verified GitHub webhook deliveries asynchronously.
- `analytics-calculations`: Computes `DAILY` and `WEEKLY` `MetricSnapshot` records; prioritizes affected repositories (`priority: 1` for `webhook`/`sync_completed`, `3` for `manual`, `5` for `scheduled`).

---

## 5. GitHub API Client (`@devpulse/github`)

- Encapsulates authenticated GitHub REST API requests using decrypted per-user OAuth tokens.
- Handles pagination (`page`, `per_page`), incremental `since` filtering, and rate-limit / HTTP error mapping (`GitHubNotFoundError`, `GitHubForbiddenError`, etc.).
- Validates webhook HMAC-SHA256 signatures via `GitHubWebhooks`.

---

## 6. Repository Synchronization Workflow

```mermaid
sequenceDiagram
  participant U as User / Scheduler
  participant API as @devpulse/api
  participant Q as BullMQ (repository-sync)
  participant WK as @devpulse/worker
  participant GH as GitHub API
  participant DB as PostgreSQL

  U->>API: POST /repositories/sync
  API->>DB: Create SyncRun (QUEUED)
  API->>Q: Enqueue sync job
  Q->>WK: Deliver job
  WK->>GH: Fetch repos / commits / PRs (paginated)
  GH-->>WK: Activity payloads
  WK->>DB: Upsert normalized records & update checkpoints
  WK->>DB: Mark SyncRun COMPLETED
```

---

## 7. Webhook Ingestion & Processing Workflow

```mermaid
sequenceDiagram
  participant GH as GitHub
  participant API as @devpulse/api
  participant DB as PostgreSQL
  participant Q as BullMQ (github-webhooks)
  participant WK as @devpulse/worker

  GH->>API: POST /webhooks/github (X-Hub-Signature-256, X-GitHub-Delivery)
  API->>API: Verify HMAC-SHA256 signature
  API->>DB: Persist WebhookDelivery (RECEIVED, unique deliveryId)
  API->>Q: Enqueue job (jobId = deliveryId)
  API-->>GH: 202 Accepted
  Q->>WK: Deliver job
  WK->>DB: Update status -> PROCESSING
  WK->>DB: Upsert Commit / PullRequest / Review / Repository
  WK->>DB: Update status -> COMPLETED (or FAILED on error)
```

---

## 8. Analytics Calculation Workflow

1. **Snapshot-First Reads**: `AnalyticsService.getRepositoryAnalytics()` checks `metric_snapshots` for an exact `(repositoryId, periodType, periodStart, periodEnd)` match before falling back to on-demand SQL aggregation.
2. **On-Demand Aggregation**: `CommitMetricsService`, `PrMetricsService`, and `ReviewMetricsService` query normalized PostgreSQL tables using UTC boundaries (`utc-period.util.ts`) and composite indexes.
3. **Asynchronous Recalculation**: `AnalyticsQueueService` deduplicates active runs by deterministic `jobId` and enqueues `AnalyticsWorker` jobs to upsert `MetricSnapshot` records idempotently.
