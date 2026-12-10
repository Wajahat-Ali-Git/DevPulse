# Repository & Activity Synchronization Guide

## 1. Manual Synchronization Workflow

Authenticated users can trigger synchronization on demand:
1. `POST /api/v1/repositories/sync` validates the user's connected `GitHubAccount` and workspace membership.
2. A `SyncRun` record is created in PostgreSQL with status `QUEUED` and a unique `correlationId`.
3. A BullMQ job is enqueued on the `repository-sync` queue.
4. `GET /api/v1/repositories/sync/history` returns paginated `SyncRun` records scoped to the user.

---

## 2. Background Job Lifecycle

```mermaid
stateDiagram-v2
  [*] --> QUEUED: Enqueued by API / Scheduler
  QUEUED --> PROCESSING: Picked up by Worker
  PROCESSING --> COMPLETED: All pages synced & checkpoints updated
  PROCESSING --> QUEUED: Transient error (exponential backoff retry)
  PROCESSING --> FAILED: Permanent error or retries exhausted
```

---

## 3. Synchronization Statuses

| Status | Meaning |
|---|---|
| `QUEUED` | `SyncRun` persisted and waiting in BullMQ |
| `PROCESSING` | Worker is actively fetching paginated data from GitHub |
| `COMPLETED` | Synchronization finished and checkpoints updated |
| `FAILED` | Exhausted retries or encountered a permanent failure (error recorded) |

---

## 4. Repository & Activity Synchronization

- **Repository Sync**: Fetches `/user/repos` with pagination and upserts `Repository` records by `githubId`.
- **Activity Sync (`SYNC_REPOSITORY_ACTIVITY`)**: Fetches commits (`/repos/:owner/:repo/commits`), pull requests (`/repos/:owner/:repo/pulls`), and reviews, upserting normalized `Commit`, `PullRequest`, and `Review` records.

---

## 5. Incremental Synchronization Checkpoints

Each `Repository` tracks:
- `lastSyncedAt` — Last successful repository metadata sync.
- `lastCommitSyncAt` — Checkpoint used as `since` for subsequent commit fetches.
- `lastPrSyncAt` — Checkpoint for incremental pull request synchronization.

Checkpoints are **only advanced after all pages succeed**, ensuring partial failures do not skip unsynced data.

---

## 6. Scheduled Synchronization Intervals

Recurring background synchronization and analytics recalculation jobs are registered via BullMQ job schedulers (`upsertJobScheduler`), keeping repository metadata and daily/weekly `MetricSnapshot` records up to date automatically.

---

## 7. Retry & Failure Handling

- **Transient Failures** (network timeouts, `5xx`, rate limits): Retried automatically with **exponential backoff** (`5` attempts for sync jobs, `3` attempts for analytics jobs).
- **Permanent Failures** (revoked OAuth token, `404` / `403` access denied): Wrapped in BullMQ `UnrecoverableError` so they fail immediately without wasting retries.

---

## 8. Duplicate Prevention & Recovery

- **Duplicate Prevention**: Active (`QUEUED` or `PROCESSING`) jobs for the same user/repository scope are deduplicated before enqueueing unless explicitly forced.
- **Recovery**: On worker startup, stale `PROCESSING` runs/deliveries are swept and reset so interrupted jobs are safely re-queued.
