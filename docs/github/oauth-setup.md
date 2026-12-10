# GitHub OAuth Setup Guide

## 1. Creating a GitHub OAuth Application

1. Open **GitHub Settings** → **Developer settings** → **OAuth Apps** → **New OAuth App**.
2. Fill in the application details:
   - **Application name**: `DevPulse (Local)` (or your environment name)
   - **Homepage URL**: `http://localhost:3000` (or your deployed frontend URL)
   - **Authorization callback URL**: `http://localhost:3001/api/v1/auth/github/callback`
3. Click **Register application**, then generate a **Client Secret** and copy both `Client ID` and `Client Secret`.

---

## 2. Callback URL Configuration

| Environment | Callback URL |
|---|---|
| Local Development | `http://localhost:3001/api/v1/auth/github/callback` |
| Staging / Production | `https://<api-domain>/api/v1/auth/github/callback` |

Ensure the callback URL configured in GitHub **exactly matches** `GITHUB_CALLBACK_URL` in your environment configuration.

---

## 3. Required Environment Variables

| Variable | Description |
|---|---|
| `GITHUB_CLIENT_ID` | OAuth App Client ID from GitHub |
| `GITHUB_CLIENT_SECRET` | OAuth App Client Secret from GitHub |
| `GITHUB_CALLBACK_URL` | Exact OAuth redirect/callback URL |
| `TOKEN_ENCRYPTION_KEY` | 64-character hex (32-byte) AES-256-GCM key used to encrypt GitHub OAuth tokens at rest |
| `JWT_SECRET` | Secret key (minimum 32 characters) for signing DevPulse session JWTs |

---

## 4. OAuth Permissions and Scopes

DevPulse requests the following GitHub OAuth scopes:
- `read:user` — Read authenticated user profile information.
- `user:email` — Read verified email addresses for account matching and commit/PR author resolution.
- `repo` — Access public and private repositories, commits, pull requests, and reviews for synchronization.

---

## 5. Token Storage and Security

- **Encryption at Rest**: GitHub OAuth access tokens are encrypted using **AES-256-GCM** (`TokenEncryptionService`) with `TOKEN_ENCRYPTION_KEY` before persistence in `github_accounts`.
- **Zero API Exposure**: Decrypted tokens are never returned in API responses (`/auth/me`, `/auth/github/associate`, `/auth/refresh`) and are redacted from application logs.
- **Session Isolation**: DevPulse issues its own short-lived JWTs and one-way SHA-256 hashed refresh tokens in `httpOnly` cookies.

---

## 6. Account Disconnection and Authorization Revocation

- **Disconnecting an Account**: Calling the disconnect endpoint removes/revokes the linked `GitHubAccount` token record in PostgreSQL, preventing any further background synchronization or GitHub API calls on behalf of that account.
- **Revoking Sessions**: Logging out (`POST /api/v1/auth/logout` or `POST /api/v1/auth/logout-all`) revokes active `Session` and `RefreshToken` records and clears auth cookies.
- **GitHub-Side Revocation**: Users can also revoke DevPulse's OAuth grant directly in **GitHub Settings** → **Applications** → **Authorized OAuth Apps**.
