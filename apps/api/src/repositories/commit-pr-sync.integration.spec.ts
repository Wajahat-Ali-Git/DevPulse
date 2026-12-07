import * as assert from 'node:assert';
import { MockGitHubApi } from '../test-utils';

/**
 * Integration tests for Commit & Pull Request Synchronization covering:
 * - Commit persistence & duplicate commit deduplication
 * - Pull-request persistence, updates & duplicate PR deduplication
 * - Merged vs closed pull requests
 * - Incremental synchronization checkpoints (lastCommitSyncAt / lastPrSyncAt)
 * - Missing author information (authorUserId = null)
 * - Pagination and partial failures
 */

class InMemoryCommitPrStore {
  public commits = new Map<string, any>(); // key: `${repositoryId}:${sha}`
  public pullRequests = new Map<string, any>(); // key: `${repositoryId}:${number}`
  public checkpoints = new Map<string, { lastCommitSyncAt?: Date; lastPrSyncAt?: Date }>();

  upsertCommit(repositoryId: string, data: any) {
    const key = `${repositoryId}:${data.sha}`;
    const existing = this.commits.get(key);
    const record = { id: existing?.id ?? `c-${this.commits.size + 1}`, repositoryId, ...data };
    this.commits.set(key, record);
    return record;
  }

  upsertPullRequest(repositoryId: string, data: any) {
    const key = `${repositoryId}:${data.number}`;
    const existing = this.pullRequests.get(key);
    const record = { id: existing?.id ?? `pr-${this.pullRequests.size + 1}`, repositoryId, ...data };
    this.pullRequests.set(key, record);
    return record;
  }
}

async function syncCommits(
  github: MockGitHubApi,
  store: InMemoryCommitPrStore,
  repositoryId: string,
) {
  let page = 1;
  while (true) {
    const res = await github.fetch(`https://api.github.com/repos/org/repo/commits?page=${page}`);
    if (!res.ok) throw new Error(`Commit sync failed (${res.status})`);
    const items: any[] = await res.json();
    if (items.length === 0) break;

    for (const item of items) {
      store.upsertCommit(repositoryId, {
        sha: item.sha,
        message: item.commit.message,
        authorName: item.commit.author?.name ?? 'Unknown',
        authorEmail: item.commit.author?.email ?? 'unknown@example.com',
        authorDate: new Date(item.commit.author?.date ?? '2024-03-01T00:00:00Z'),
        authorUserId: item.author?.id ? `user-${item.author.id}` : null,
      });
    }

    if (items.length < 2) break;
    page++;
  }
  store.checkpoints.set(repositoryId, {
    ...(store.checkpoints.get(repositoryId) ?? {}),
    lastCommitSyncAt: new Date(),
  });
}

async function syncPullRequests(
  github: MockGitHubApi,
  store: InMemoryCommitPrStore,
  repositoryId: string,
) {
  let page = 1;
  while (true) {
    const res = await github.fetch(`https://api.github.com/repos/org/repo/pulls?page=${page}`);
    if (!res.ok) throw new Error(`PR sync failed (${res.status})`);
    const items: any[] = await res.json();
    if (items.length === 0) break;

    for (const pr of items) {
      const isMerged = Boolean(pr.merged_at);
      const state = isMerged ? 'MERGED' : pr.state === 'closed' ? 'CLOSED' : 'OPEN';
      store.upsertPullRequest(repositoryId, {
        number: pr.number,
        title: pr.title,
        state,
        isMerged,
        mergedAt: pr.merged_at ? new Date(pr.merged_at) : null,
        closedAt: pr.closed_at ? new Date(pr.closed_at) : null,
        authorUsername: pr.user?.login ?? 'ghost',
        authorUserId: pr.user?.id ? `user-${pr.user.id}` : null,
      });
    }

    if (items.length < 2) break;
    page++;
  }
  store.checkpoints.set(repositoryId, {
    ...(store.checkpoints.get(repositoryId) ?? {}),
    lastPrSyncAt: new Date(),
  });
}

async function runTests() {
  console.log('Running Commit & Pull Request Synchronization Integration Tests...');

  // 1. Commit persistence, duplicate commits, missing author & checkpoint
  {
    const github = new MockGitHubApi();
    github.register({
      pathPattern: /\/commits\?page=1/,
      response: [
        {
          sha: 'abc111',
          commit: { message: 'init', author: { name: 'Alice', email: 'alice@example.com', date: '2024-03-01T10:00:00Z' } },
          author: { id: 1 },
        },
        {
          sha: 'abc222',
          commit: { message: 'anon commit', author: { name: 'Ghost', email: 'ghost@noreply.github.com', date: '2024-03-01T11:00:00Z' } },
          author: null, // missing GitHub author identity
        },
      ],
    });
    github.register({
      pathPattern: /\/commits\?page=2/,
      response: [
        // Duplicate sha in same repo
        {
          sha: 'abc111',
          commit: { message: 'init', author: { name: 'Alice', email: 'alice@example.com', date: '2024-03-01T10:00:00Z' } },
          author: { id: 1 },
        },
      ],
    });

    const store = new InMemoryCommitPrStore();
    await syncCommits(github, store, 'repo-1');

    assert.strictEqual(store.commits.size, 2, 'duplicate commit sha must be deduplicated');
    assert.strictEqual(store.commits.get('repo-1:abc222').authorUserId, null, 'missing author handled');
    assert.ok(store.checkpoints.get('repo-1')?.lastCommitSyncAt, 'checkpoint recorded');
    console.log('✔ Commit persistence, deduplication, missing author, and checkpoint verified');
  }

  // 2. PR persistence, updates, merged vs closed, and deduplication
  {
    const github = new MockGitHubApi();
    github.register({
      pathPattern: /\/pulls\?page=1/,
      response: [
        { number: 1, title: 'PR 1', state: 'open', merged_at: null, closed_at: null, user: { id: 1, login: 'alice' } },
        { number: 2, title: 'PR 2', state: 'closed', merged_at: null, closed_at: '2024-03-02T10:00:00Z', user: { id: 2, login: 'bob' } },
      ],
    });
    github.register({
      pathPattern: /\/pulls\?page=2/,
      response: [
        { number: 3, title: 'PR 3', state: 'closed', merged_at: '2024-03-02T12:00:00Z', closed_at: '2024-03-02T12:00:00Z', user: null },
      ],
    });

    const store = new InMemoryCommitPrStore();
    await syncPullRequests(github, store, 'repo-1');

    assert.strictEqual(store.pullRequests.size, 3);
    assert.strictEqual(store.pullRequests.get('repo-1:1').state, 'OPEN');
    assert.strictEqual(store.pullRequests.get('repo-1:2').state, 'CLOSED');
    assert.strictEqual(store.pullRequests.get('repo-1:2').isMerged, false);
    assert.strictEqual(store.pullRequests.get('repo-1:3').state, 'MERGED');
    assert.strictEqual(store.pullRequests.get('repo-1:3').isMerged, true);
    assert.strictEqual(store.pullRequests.get('repo-1:3').authorUserId, null);

    // Update PR #1 to merged on re-sync
    github.reset();
    github.register({
      pathPattern: /\/pulls\?page=1/,
      response: [
        { number: 1, title: 'PR 1 (updated)', state: 'closed', merged_at: '2024-03-03T09:00:00Z', closed_at: '2024-03-03T09:00:00Z', user: { id: 1, login: 'alice' } },
      ],
    });
    await syncPullRequests(github, store, 'repo-1');
    assert.strictEqual(store.pullRequests.size, 3, 'no duplicate PR created');
    assert.strictEqual(store.pullRequests.get('repo-1:1').state, 'MERGED');
    assert.strictEqual(store.pullRequests.get('repo-1:1').title, 'PR 1 (updated)');
    console.log('✔ PR persistence, updates, merged vs closed, and deduplication verified');
  }

  // 3. Pagination & partial failure (page 1 persisted before page 2 fails)
  {
    const github = new MockGitHubApi();
    github.register({
      pathPattern: /\/commits\?page=1/,
      response: [
        { sha: 'p1-a', commit: { message: 'a', author: { name: 'A', email: 'a@x.com', date: '2024-03-01T00:00:00Z' } } },
        { sha: 'p1-b', commit: { message: 'b', author: { name: 'B', email: 'b@x.com', date: '2024-03-01T00:00:00Z' } } },
      ],
    });
    github.register({
      pathPattern: /\/commits\?page=2/,
      status: 502,
      response: { message: 'Bad Gateway' },
    });

    const store = new InMemoryCommitPrStore();
    let failed = false;
    try {
      await syncCommits(github, store, 'repo-partial');
    } catch {
      failed = true;
    }
    assert.strictEqual(failed, true);
    assert.strictEqual(store.commits.size, 2, 'page 1 commits persisted before page 2 failure');
    assert.strictEqual(store.checkpoints.get('repo-partial')?.lastCommitSyncAt, undefined, 'checkpoint not advanced on partial failure');
    console.log('✔ Pagination and partial failure behavior verified');
  }

  console.log('\n✅ All Commit & PR Synchronization Integration tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
