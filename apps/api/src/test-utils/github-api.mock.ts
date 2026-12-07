export interface MockGitHubRoute {
  method?: string;
  pathPattern: RegExp;
  status?: number;
  response: any;
}

/**
 * Lightweight mock for external GitHub API HTTP requests so tests never
 * depend on real GitHub credentials or network access.
 */
export class MockGitHubApi {
  private readonly routes: MockGitHubRoute[] = [];
  public readonly requests: Array<{ method: string; url: string }> = [];

  register(route: MockGitHubRoute): this {
    this.routes.push(route);
    return this;
  }

  async fetch(url: string, init?: { method?: string }): Promise<{
    ok: boolean;
    status: number;
    json: () => Promise<any>;
  }> {
    const method = (init?.method ?? 'GET').toUpperCase();
    this.requests.push({ method, url });

    const matched = this.routes.find(
      (r) =>
        (!r.method || r.method.toUpperCase() === method) &&
        r.pathPattern.test(url),
    );

    if (!matched) {
      return {
        ok: false,
        status: 404,
        json: async () => ({ message: `Mock GitHub route not found: ${method} ${url}` }),
      };
    }

    const status = matched.status ?? 200;
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => matched.response,
    };
  }

  reset(): void {
    this.routes.length = 0;
    this.requests.length = 0;
  }
}
