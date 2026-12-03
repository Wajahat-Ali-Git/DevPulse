export interface ReportingPeriodMetadata {
  from: string | null;
  to: string | null;
}

export interface DataFreshnessMetadata {
  lastCalculatedAt: string;
  status: 'fresh' | 'cached';
}

export interface AnalyticsResponseMetadata {
  period: ReportingPeriodMetadata;
  dataFreshness: DataFreshnessMetadata;
}

export interface AnalyticsOverviewResponseDto {
  userId: string;
  summary: {
    totalRepositories: number;
    totalCommits: number;
    uniqueContributors: number;
    totalPullRequests: number;
    totalReviews: number;
    mergeRatePercent: number | null;
  };
  activity: {
    totalCommits: number;
    uniqueContributors: number;
  };
  pullRequests: {
    total: number;
    open: number;
    closed: number;
    merged: number;
    mergeRatePercent: number | null;
  };
  reviews: {
    total: number;
    approved: number;
    changesRequested: number;
    commented: number;
    dismissed: number;
  };
  repositories: {
    total: number;
  };
  lastCalculatedAt: string;
  metadata: AnalyticsResponseMetadata;
}
