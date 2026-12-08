import { randomUUID } from 'node:crypto';

let seq = 1;
function nextSeq(): number {
  return seq++;
}

export function resetFixtureSequence(): void {
  seq = 1;
}

export function buildUserFixture(overrides: Record<string, any> = {}) {
  const n = nextSeq();
  return {
    id: randomUUID(),
    email: `test-user-${n}@example.com`,
    name: `Test User ${n}`,
    role: 'MEMBER',
    avatarUrl: null,
    ...overrides,
  };
}

export function buildWorkspaceFixture(overrides: Record<string, any> = {}) {
  const n = nextSeq();
  return {
    id: randomUUID(),
    name: `Test Workspace ${n}`,
    slug: `test-workspace-${n}`,
    ...overrides,
  };
}

export function buildRepositoryFixture(
  workspaceId: string,
  overrides: Record<string, any> = {},
) {
  const n = nextSeq();
  return {
    id: randomUUID(),
    workspaceId,
    name: `repo-${n}`,
    fullName: `test-org/repo-${n}`,
    githubId: BigInt(100_000 + n),
    url: `https://github.com/test-org/repo-${n}`,
    defaultBranch: 'main',
    isPrivate: false,
    isFork: false,
    status: 'ACTIVE',
    ...overrides,
  };
}

export function buildCommitFixture(
  repositoryId: string,
  overrides: Record<string, any> = {},
) {
  const n = nextSeq();
  return {
    id: randomUUID(),
    repositoryId,
    sha: `sha-${n}-${randomUUID().slice(0, 8)}`,
    message: `feat: test commit ${n}`,
    authorName: `Test Author ${n}`,
    authorEmail: `author-${n}@example.com`,
    authorDate: new Date('2024-03-01T12:00:00Z'),
    authorUserId: null,
    ...overrides,
  };
}

export function buildPullRequestFixture(
  repositoryId: string,
  overrides: Record<string, any> = {},
) {
  const n = nextSeq();
  return {
    id: randomUUID(),
    repositoryId,
    githubId: BigInt(200_000 + n),
    number: n,
    title: `Test PR #${n}`,
    state: 'OPEN',
    authorUsername: `tester-${n}`,
    authorUserId: null,
    sourceBranch: `feat/test-${n}`,
    targetBranch: 'main',
    isDraft: false,
    isMerged: false,
    githubCreatedAt: new Date('2024-03-01T10:00:00Z'),
    githubUpdatedAt: new Date('2024-03-01T10:00:00Z'),
    mergedAt: null,
    closedAt: null,
    ...overrides,
  };
}

export function buildReviewFixture(
  pullRequestId: string,
  overrides: Record<string, any> = {},
) {
  const n = nextSeq();
  return {
    id: randomUUID(),
    pullRequestId,
    githubId: BigInt(300_000 + n),
    authorUsername: `reviewer-${n}`,
    authorUserId: null,
    state: 'APPROVED',
    submittedAt: new Date('2024-03-01T11:00:00Z'),
    ...overrides,
  };
}
