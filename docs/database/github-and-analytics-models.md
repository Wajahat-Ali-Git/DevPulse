# Database Models: GitHub Integration & Analytics

## Entity-Relationship Diagram

```mermaid
erDiagram
  User ||--o{ GitHubAccount : "links"
  User ||--o{ WorkspaceMember : "belongs to"
  Workspace ||--o{ WorkspaceMember : "has"
  Workspace ||--o{ Repository : "owns"
  Repository ||--o{ Commit : "contains"
  Repository ||--o{ PullRequest : "contains"
  PullRequest ||--o{ Review : "receives"
  Repository ||--o{ WebhookDelivery : "receives"
  User ||--o{ SyncRun : "triggers"
  User ||--o{ MetricSnapshot : "owns"
  Repository ||--o{ MetricSnapshot : "scoped to"
```

---

## Core Models & Uniqueness Constraints

| Model | Table | Key Fields | Uniqueness Constraints |
|---|---|---|---|
| `GitHubAccount` | `github_accounts` | `userId`, `githubUserId`, `username`, `encryptedAccessToken` | `UNIQUE(github_user_id)` |
| `Repository` | `repositories` | `workspaceId`, `githubId`, `fullName`, `status`, `lastSyncedAt`, `lastCommitSyncAt`, `lastPrSyncAt` | `UNIQUE(github_id)` |
| `Commit` | `commits` | `repositoryId`, `sha`, `authorName`, `authorEmail`, `authorDate`, `authorUserId` | `UNIQUE(repository_id, sha)` |
| `PullRequest` | `pull_requests` | `repositoryId`, `githubId`, `number`, `state` (`OPEN\|CLOSED\|MERGED`), `isMerged`, `mergedAt`, `closedAt`, `githubCreatedAt` | `UNIQUE(github_id)`, `UNIQUE(repository_id, number)` |
| `Review` | `reviews` | `pullRequestId`, `githubId`, `authorUsername`, `authorUserId`, `state`, `submittedAt` | `UNIQUE(github_id)` |
| `WebhookDelivery` | `webhook_deliveries` | `deliveryId`, `event`, `status`, `attemptCount`, `error`, `repositoryId` | `UNIQUE(delivery_id)` |
| `SyncRun` | `sync_runs` | `userId`, `workspaceId`, `status`, `correlationId` | Primary key `id` |
| `AnalyticsCalculationRun` | `analytics_calculation_runs` | `jobId`, `userId`, `repositoryId`, `periodType`, `status`, `error` | `UNIQUE(job_id)` |
| `MetricSnapshot` | `metric_snapshots` | `userId`, `repositoryId` (nullable), `periodType` (`DAILY\|WEEKLY`), `periodStart`, `periodEnd`, `totalCommits`, `mergeRate`, `averageTimeToMerge`, `totalReviews` | `UNIQUE(user_id, repository_id, period_type, period_start)` |

---

## Key Indexes for Analytics Performance

- `commits`: `(repository_id, author_date)`, `(author_user_id, author_date)`
- `pull_requests`: `(repository_id, github_created_at)`, `(repository_id, merged_at)`, `(author_user_id, github_created_at)`
- `reviews`: `(pull_request_id, submitted_at)`, `(author_user_id, submitted_at)`
- `metric_snapshots`: `(user_id)`, `(repository_id)`, `(period_type, period_start)`
