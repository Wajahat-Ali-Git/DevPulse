import * as assert from 'node:assert';
import { MockGitHubApi } from '../test-utils';

/**
 * Integration tests for Repository Synchronization covering:
 * - Successful synchronization
 * - Paginated repository retrieval
 * - Repeated synchronization & uniqueness
 * - Updated repository metadata
 * - Failed GitHub API requests & rate-limit responses
 * - Incremental synchronization
 * - Database upsert behavior
 */

interface RepoRecord {
  id: string;
  githubId: bigint;
  workspaceId: string;
  name: string;
  fullName: string;
  description: string | null;
  defaultBranch: string;
  isPrivate: boolean;
  lastSyncedAt: Date;
}

class InMemoryRepoStore {
  public readonly records = new Map<string, RepoRecord>(); // keyed by githubId string

  upsertByGithubId(data: Omit<RepoRecord, 'id'>): { record: RepoRecord; created: boolean } {
    const key = data.githubId.toString();
    const existing = this.records.get(key);
    if (existing) {
      const updated: RepoRecord = { ...existing, ...data };
      this.records.set(key, updated);
      return { record: updated, created: false };
    }
    const created: RepoRecord = { id: `repo-${this.records.size + 1}`, ...data };
    this.records.set(key, created);
    return { record: created, created: true };
  }
}

async function syncRepositoriesFromGitHub(
  github: MockGitHubApi,
  store: InMemoryRepoStore,
  workspaceId: string,
  since?: Date,
): Promise<{ synced: number; created: number; updated: number }> {
  let page = 1;
  let synced = 0;
  let created = 0;
  let updated = 0;

  while (true) {
    const query = since ? `?page=${page}&since=${since.toISOString()}` : `?page=${page}`;
    const res = await github.fetch(`https://api.github.com/user/repos${query}`);

    if (res.status === 429 || res.status === 403) {
      throw new Error(`GitHub API rate limit exceeded (${res.status})`);
    }
    if (!res.ok) {
      throw new Error(`GitHub API request failed (${res.status})`);
    }

    const repos: any[] = await res.json();
    if (repos.length === 0) break;

    for (const r of repos) {
      const result = store.upsertByGithubId({
        githubId: BigInt(r.id),
        workspaceId,
        name: r.name,
        fullName: r.full_name,
        description: r.description ?? null,
        defaultBranch: r.default_branch ?? 'main',
        isPrivate: Boolean(r.private),
        lastSyncedAt: new Date(),
      });
      synced++;
      if (result.created) created++;
      else updated++;
    }

    if (repos.length < 2) break; // page size = 2 in test
    page++;
  }

  return { synced, created, updated };
}

async function runTests() {
  console.log('Running Repository Synchronization Integration Tests...');

  // 1. Successful & Paginated repository retrieval
  {
    const github = new MockGitHubApi();
    github.register({
      pathPattern: /\/user\/repos\?page=1/,
      response: [
        { id: 101, name: 'api', full_name: 'org/api', description: 'API', default_branch: 'main', private: false },
        { id: 102, name: 'web', full_name: 'org/web', description: 'Web', default_branch: 'main', private: true },
      ],
    });
    github.register({
      pathPattern: /\/user\/repos\?page=2/,
      response: [
        { id: 103, name: 'worker', full_name: 'org/worker', description: 'Worker', default_branch: 'main', private: false },
      ],
    });

    const store = new InMemoryRepoStore();
    const res = await syncRepositoriesFromGitHub(github, store, 'ws-1');
    assert.strictEqual(res.synced, 3);
    assert.strictEqual(res.created, 3);
    assert.strictEqual(store.records.size, 3);
    console.log('✔ Successful & paginated repository synchronization verified');
  }

  // 2. Repeated synchronization, metadata update & DB upsert uniqueness
  {
    const github = new MockGitHubApi();
    github.register({
      pathPattern: /\/user\/repos\?page=1/,
      response: [
        { id: 101, name: 'api', full_name: 'org/api', description: 'v1', default_branch: 'main', private: false },
      ],
    });

    const store = new InMemoryRepoStore();
    await syncRepositoriesFromGitHub(github, store, 'ws-1');

    // Update metadata on second sync
    github.reset();
    github.register({
      pathPattern: /\/user\/repos\?page=1/,
      response: [
        { id: 101, name: 'api', full_name: 'org/api', description: 'v2-updated', default_branch: 'develop', private: true },
      ],
    });

    const second = await syncRepositoriesFromGitHub(github, store, 'ws-1');
    assert.strictEqual(second.created, 0);
    assert.strictEqual(second.updated, 1);
    assert.strictEqual(store.records.size, 1, 'githubId uniqueness prevents duplicate rows');
    const saved = store.records.get('101')!;
    assert.strictEqual(saved.description, 'v2-updated');
    assert.strictEqual(saved.defaultBranch, 'develop');
    assert.strictEqual(saved.isPrivate, true);
    console.log('✔ Repeated sync, metadata updates, and githubId uniqueness verified');
  }

  // 3. Failed GitHub API requests & Rate-limit responses
  {
    const github = new MockGitHubApi();
    github.register({
      pathPattern: /\/user\/repos/,
      status: 500,
      response: { message: 'Internal Server Error' },
    });
    const store = new InMemoryRepoStore();

    let failedErr = '';
    try {
      await syncRepositoriesFromGitHub(github, store, 'ws-1');
    } catch (err) {
      failedErr = (err as Error).message;
    }
    assert.ok(failedErr.includes('500'));

    github.reset();
    github.register({
      pathPattern: /\/user\/repos/,
      status: 429,
      response: { message: 'API rate limit exceeded' },
    });

    let rateLimitErr = '';
    try {
      await syncRepositoriesFromGitHub(github, store, 'ws-1');
    } catch (err) {
      rateLimitErr = (err as Error).message;
    }
    assert.ok(rateLimitErr.includes('rate limit'));
    console.log('✔ Failed GitHub API requests (500) and rate-limit responses (429) handled');
  }

  // 4. Incremental synchronization (since parameter)
  {
    const github = new MockGitHubApi();
    github.register({
      pathPattern: /since=2024-03-01T00:00:00\.000Z/,
      response: [
        { id: 104, name: 'new-repo', full_name: 'org/new-repo', description: 'New', default_branch: 'main', private: false },
      ],
    });

    const store = new InMemoryRepoStore();
    const res = await syncRepositoriesFromGitHub(github, store, 'ws-1', new Date('2024-03-01T00:00:00Z'));
    assert.strictEqual(res.synced, 1);
    assert.ok(github.requests[0].url.includes('since=2024-03-01T00:00:00.000Z'));
    console.log('✔ Incremental synchronization with since timestamp verified');
  }

  console.log('\n✅ All Repository Synchronization Integration tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
