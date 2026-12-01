-- CreateEnum
CREATE TYPE "CalculationRunStatus" AS ENUM ('QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED');

-- CreateTable
CREATE TABLE "analytics_calculation_runs" (
    "id" TEXT NOT NULL,
    "job_id" TEXT NOT NULL,
    "user_id" TEXT,
    "repository_id" TEXT,
    "period_type" "SnapshotPeriodType" NOT NULL,
    "period_start" TIMESTAMP(3) NOT NULL,
    "period_end" TIMESTAMP(3) NOT NULL,
    "trigger" TEXT NOT NULL,
    "status" "CalculationRunStatus" NOT NULL DEFAULT 'QUEUED',
    "error" TEXT,
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "analytics_calculation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "analytics_calculation_runs_job_id_key" ON "analytics_calculation_runs"("job_id");

-- CreateIndex
CREATE INDEX "analytics_calculation_runs_repository_id_idx" ON "analytics_calculation_runs"("repository_id");

-- CreateIndex
CREATE INDEX "analytics_calculation_runs_user_id_idx" ON "analytics_calculation_runs"("user_id");

-- CreateIndex
CREATE INDEX "analytics_calculation_runs_status_idx" ON "analytics_calculation_runs"("status");
