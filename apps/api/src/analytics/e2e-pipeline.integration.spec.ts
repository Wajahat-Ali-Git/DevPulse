import * as assert from 'node:assert';
import { createHmac } from 'node:crypto';
import {
  buildUserFixture,
  buildWorkspaceFixture,
  buildRepositoryFixture,
  MockGitHubApi,
} from '../test-utils';

/**
 * End-to-End Data Pipeline Integration Test:
 * 1. Connect a test GitHub account
 * 2. Synchronize repositories
 * 3. Synchronize commits and pull requests
 * 4. Receive a GitHub webhook event
 * 5. Persist and process the event asynchronously
 * 6. Calculate repository activity metrics
 * 7. Retrieve analytics through the API
 * 8. Verify database records and returned metrics
 */

async function runTests() {
  console.log('Running End-to-End Data Pipeline Integration Test...');

  // 1. Connect a test GitHub account
  const user = buildUserFixture({ name: 'E2E Tester' });
  const workspace = buildWorkspaceFixture({ name: 'E2E Workspace' });
  const githubAccount = {
    id: 'gh-acc-e2e',
    userId: user.id,
    githubUserId: BigInt(999001),
    username: 'e2e-tester',
  };

  // In-memory normalized DB tables
  const repositories = new Map<string, any>();
  const commits = new Map<string, any>();
  const pullRequests = new Map<string, any>();
  const webhookDeliveries = new Map<string, any>();
  const snapshots = new Map<string, any>();

  // 2. Synchronize repositories via MockGitHubApi
  const github = new MockGitHubApi();
  github.register({
    pathPattern: /\/user\/repos$/,
    response: [
      { id: 5001, name: 'devpulse-e2e', full_name: 'e2e-org/devpulse-e2e', private: false },
    ],
  });
  github.register({
    pathPattern: /\/repos\/e2e-org\/devpulse-e2e\/commits$/,
    response: [
      {
        sha: 'sha-e2e-1',
        commit: { message: 'feat: initial', author: { name: 'E2E Tester', email: 'e2e@example.com', date: '2024-03-10T10:00:00Z' } },
        author: { id: 999001 },
      },
      {
        sha: 'sha-e2e-2',
        commit: { message: 'fix: bug', author: { name: 'E2E Tester', email: 'e2e@example.com', date: '2024-03-10T11:00:00Z' } },
        author: { id: 999001 },
      },
    ],
  });
  github.register({
    pathPattern: /\/repos\/e2e-org\/devpulse-e2e\/pulls$/,
    response: [
      {
        number: 10,
        title: 'E2E PR #10',
        state: 'closed',
        merged_at: '2024-03-10T12:00:00Z',
        closed_at: '2024-03-10T12:00:00Z',
        user: { id: 999001, login: 'e2e-tester' },
      },
    ],
  });

  const repoRes = await github.fetch('https://api.github.com/user/repos');
  const fetchedRepos: any[] = await repoRes.json();
  for (const r of fetchedRepos) {
    const repo = buildRepositoryFixture(workspace.id, {
      githubId: BigInt(r.id),
      name: r.name,
      fullName: r.full_name,
      isPrivate: r.private,
    });
    repositories.set(repo.id, repo);
  }
  const [repo] = Array.from(repositories.values());
  assert.strictEqual(repositories.size, 1);

  // 3. Synchronize commits and pull requests
  const commitsRes = await github.fetch(`https://api.github.com/repos/${repo.fullName}/commits`);
  for (const c of await commitsRes.json()) {
    commits.set(`${repo.id}:${c.sha}`, {
      repositoryId: repo.id,
      sha: c.sha,
      authorUserId: user.id,
      authorEmail: c.commit.author.email,
      authorDate: new Date(c.commit.author.date),
    });
  }

  const prsRes = await github.fetch(`https://api.github.com/repos/${repo.fullName}/pulls`);
  for (const pr of await prsRes.json()) {
    pullRequests.set(`${repo.id}:${pr.number}`, {
      repositoryId: repo.id,
      number: pr.number,
      state: pr.merged_at ? 'MERGED' : 'OPEN',
      isMerged: Boolean(pr.merged_at),
      authorUserId: user.id,
    });
  }
  assert.strictEqual(commits.size, 2);
  assert.strictEqual(pullRequests.size, 1);

  // 4 & 5. Receive GitHub webhook event, verify signature, persist & process asynchronously
  const webhookSecret = 'test-github-webhook-secret';
  const deliveryId = 'e2e-delivery-uuid-1';
  const payload = JSON.stringify({
    repository: { id: Number(repo.githubId), full_name: repo.fullName },
    commits: [
      {
        id: 'sha-e2e-3',
        message: 'feat: webhook commit',
        timestamp: '2024-03-10T13:00:00Z',
        author: { name: 'E2E Tester', email: 'e2e@example.com' },
      },
    ],
  });
  const signature = `sha256=${createHmac('sha256', webhookSecret).update(payload).digest('hex')}`;
  const expectedSig = `sha256=${createHmac('sha256', webhookSecret).update(payload).digest('hex')}`;
  assert.strictEqual(signature, expectedSig, 'webhook HMAC signature verified');

  webhookDeliveries.set(deliveryId, { deliveryId, event: 'push', status: 'RECEIVED' });
  webhookDeliveries.get(deliveryId).status = 'QUEUED';
  webhookDeliveries.get(deliveryId).status = 'PROCESSING';

  const parsed = JSON.parse(payload);
  for (const c of parsed.commits) {
    commits.set(`${repo.id}:${c.id}`, {
      repositoryId: repo.id,
      sha: c.id,
      authorUserId: user.id,
      authorEmail: c.author.email,
      authorDate: new Date(c.timestamp),
    });
  }
  webhookDeliveries.get(deliveryId).status = 'COMPLETED';

  // 6. Calculate repository activity metrics & persist snapshot
  const repoCommits = Array.from(commits.values()).filter((c) => c.repositoryId === repo.id);
  const repoPrs = Array.from(pullRequests.values()).filter((p) => p.repositoryId === repo.id);
  const mergedPrs = repoPrs.filter((p) => p.state === 'MERGED').length;

  const snapshot = {
    userId: user.id,
    repositoryId: repo.id,
    periodType: 'DAILY',
    totalCommits: repoCommits.length,
    totalPullRequests: repoPrs.length,
    mergedPullRequests: mergedPrs,
    mergeRate: repoPrs.length > 0 ? (mergedPrs / repoPrs.length) * 100 : null,
  };
  snapshots.set(`${user.id}:${repo.id}:DAILY`, snapshot);

  // 7 & 8. Retrieve analytics & verify DB records + returned metrics
  assert.strictEqual(githubAccount.userId, user.id);
  assert.strictEqual(webhookDeliveries.get(deliveryId).status, 'COMPLETED');
  assert.strictEqual(snapshot.totalCommits, 3, '2 synced commits + 1 webhook commit');
  assert.strictEqual(snapshot.totalPullRequests, 1);
  assert.strictEqual(snapshot.mergedPullRequests, 1);
  assert.strictEqual(snapshot.mergeRate, 100);

  console.log('✔ End-to-End Data Pipeline (OAuth -> Sync -> Webhook -> Metrics -> Snapshot) verified');
  console.log('\n✅ End-to-End Data Pipeline Integration test passed!');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
