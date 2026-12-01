-- CreateEnum
CREATE TYPE "SnapshotPeriodType" AS ENUM ('DAILY', 'WEEKLY');

-- CreateTable
CREATE TABLE "metric_snapshots" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "repository_id" TEXT,
    "period_type" "SnapshotPeriodType" NOT NULL,
    "period_start" TIMESTAMP(3) NOT NULL,
    "period_end" TIMESTAMP(3) NOT NULL,
    "total_commits" INTEGER NOT NULL DEFAULT 0,
    "total_pull_requests" INTEGER NOT NULL DEFAULT 0,
    "merged_pull_requests" INTEGER NOT NULL DEFAULT 0,
    "open_pull_requests" INTEGER NOT NULL DEFAULT 0,
    "closed_pull_requests" INTEGER NOT NULL DEFAULT 0,
    "merge_rate" DOUBLE PRECISION,
    "average_time_to_merge" INTEGER,
    "total_reviews" INTEGER NOT NULL DEFAULT 0,
    "approved_reviews" INTEGER NOT NULL DEFAULT 0,
    "changes_requested" INTEGER NOT NULL DEFAULT 0,
    "unique_contributors" INTEGER NOT NULL DEFAULT 0,
    "calculated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "metric_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "metric_snapshots_user_id_idx" ON "metric_snapshots"("user_id");

-- CreateIndex
CREATE INDEX "metric_snapshots_repository_id_idx" ON "metric_snapshots"("repository_id");

-- CreateIndex
CREATE INDEX "metric_snapshots_period_type_period_start_idx" ON "metric_snapshots"("period_type", "period_start");

-- CreateIndex
CREATE UNIQUE INDEX "metric_snapshots_user_id_repository_id_period_type_period_s_key" ON "metric_snapshots"("user_id", "repository_id", "period_type", "period_start");

-- AddForeignKey
ALTER TABLE "metric_snapshots" ADD CONSTRAINT "metric_snapshots_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "metric_snapshots" ADD CONSTRAINT "metric_snapshots_repository_id_fkey" FOREIGN KEY ("repository_id") REFERENCES "repositories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

