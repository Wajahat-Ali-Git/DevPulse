-- CreateIndex
CREATE INDEX "commits_repository_id_author_date_idx" ON "commits"("repository_id", "author_date");

-- CreateIndex
CREATE INDEX "commits_author_user_id_author_date_idx" ON "commits"("author_user_id", "author_date");

-- CreateIndex
CREATE INDEX "pull_requests_repository_id_github_created_at_idx" ON "pull_requests"("repository_id", "github_created_at");

-- CreateIndex
CREATE INDEX "pull_requests_repository_id_merged_at_idx" ON "pull_requests"("repository_id", "merged_at");

-- CreateIndex
CREATE INDEX "pull_requests_author_user_id_github_created_at_idx" ON "pull_requests"("author_user_id", "github_created_at");

-- CreateIndex
CREATE INDEX "reviews_pull_request_id_submitted_at_idx" ON "reviews"("pull_request_id", "submitted_at");

-- CreateIndex
CREATE INDEX "reviews_author_user_id_submitted_at_idx" ON "reviews"("author_user_id", "submitted_at");
