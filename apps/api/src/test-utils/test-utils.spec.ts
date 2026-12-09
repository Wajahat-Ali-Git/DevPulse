import * as assert from 'node:assert';
import {
  resetFixtureSequence,
  buildUserFixture,
  buildWorkspaceFixture,
  buildRepositoryFixture,
  buildCommitFixture,
  buildPullRequestFixture,
  buildReviewFixture,
  MockGitHubApi,
} from './index';

async function runTests() {
  console.log('Running Test Infrastructure Unit Tests...');

  // 1. Factories produce deterministic, valid fixtures
  {
    resetFixtureSequence();
    const user = buildUserFixture();
    const ws = buildWorkspaceFixture();
    const repo = buildRepositoryFixture(ws.id);
    const commit = buildCommitFixture(repo.id);
    const pr = buildPullRequestFixture(repo.id);
    const review = buildReviewFixture(pr.id);

    assert.ok(user.id && user.email.includes('test-user-1'));
    assert.strictEqual(repo.workspaceId, ws.id);
    assert.strictEqual(commit.repositoryId, repo.id);
    assert.strictEqual(pr.repositoryId, repo.id);
    assert.strictEqual(review.pullRequestId, pr.id);
    console.log('✔ Factories: generate isolated user, workspace, repo, commit, PR, and review fixtures');
  }

  // 2. MockGitHubApi intercepts external GitHub API requests without credentials
  {
    const github = new MockGitHubApi();
    github.register({
      pathPattern: /\/user\/repos$/,
      response: [{ id: 1, full_name: 'test-org/repo-1' }],
    });

    const res = await github.fetch('https://api.github.com/user/repos');
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data[0].full_name, 'test-org/repo-1');

    const missing = await github.fetch('https://api.github.com/unknown');
    assert.strictEqual(missing.ok, false);
    assert.strictEqual(missing.status, 404);
    assert.strictEqual(github.requests.length, 2);
    console.log('✔ MockGitHubApi: mocks GitHub REST endpoints without real credentials');
  }

  console.log('\n✅ All Test Infrastructure tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
