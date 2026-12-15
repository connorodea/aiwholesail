import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

import type { User } from '../api-client';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');

// In-memory Web Storage polyfill for Node test environment
class MemoryStorage {
  private store = new Map<string, string>();

  get length(): number {
    return this.store.size;
  }

  clear(): void {
    this.store.clear();
  }

  getItem(key: string): string | null {
    return this.store.has(key) ? (this.store.get(key) as string) : null;
  }

  key(index: number): string | null {
    return Array.from(this.store.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    this.store.delete(key);
  }

  setItem(key: string, value: string): void {
    this.store.set(key, String(value));
  }
}

const memoryStorage = new MemoryStorage();
Object.defineProperty(globalThis, 'localStorage', {
  value: memoryStorage,
  configurable: true,
  writable: true,
});

interface ApiClientModule {
  isJwtExpiredOrExpiring: (token: string | null | undefined, skewSeconds?: number) => boolean;
  ensureFreshAccessToken: (fallbackToken?: string, skewSeconds?: number) => Promise<string | null>;
  fetchWithAuth: (url: string, init?: RequestInit, fallbackToken?: string) => Promise<Response>;
  tokenStorage: {
    getAccessToken: () => string | null;
    setAccessToken: (token: string) => void;
    getRefreshToken: () => string | null;
    setRefreshToken: (token: string) => void;
    getUser: () => User | null;
    setUser: (user: User) => void;
    clear: () => void;
  };
  onAuthStateChange: (cb: (user: User | null) => void) => () => void;
  auth: {
    getSession: () => { access_token: string | null } | null;
  };
  __test: {
    resetRefreshState: () => void;
  };
}

async function loadApiClient(): Promise<ApiClientModule> {
  const built = await esbuild.build({
    entryPoints: [path.resolve(REPO_ROOT, 'src/lib/api-client.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    alias: {
      '@': path.resolve(REPO_ROOT, 'src'),
    },
    define: {
      'import.meta.env.VITE_API_URL': JSON.stringify('http://127.0.0.1:3203'),
      'import.meta.env': '{}',
    },
  });

  const code = built.outputFiles[0].text;
  const dataUrl = `data:text/javascript;base64,${Buffer.from(code, 'utf8').toString('base64')}`;
  return (await import(dataUrl)) as ApiClientModule;
}

function makeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.test_signature`;
}

const apiPromise = loadApiClient();

test('isJwtExpiredOrExpiring evaluates expired JWTs, valid future JWTs, skew windows, and opaque test tokens safely', async () => {
  const { isJwtExpiredOrExpiring } = await apiPromise;
  const nowSec = Math.floor(Date.now() / 1000);

  const expiredJwt = makeJwt({ sub: 'usr_1', exp: nowSec - 300 });
  const expiringSoonJwt = makeJwt({ sub: 'usr_1', exp: nowSec + 30 });
  const validFutureJwt = makeJwt({ sub: 'usr_1', exp: nowSec + 900 });

  assert.equal(isJwtExpiredOrExpiring(expiredJwt), true, 'expired JWT must return true');
  assert.equal(isJwtExpiredOrExpiring(expiringSoonJwt, 60), true, 'JWT inside skew window must return true');
  assert.equal(isJwtExpiredOrExpiring(validFutureJwt, 60), false, 'valid future JWT must return false');
  assert.equal(isJwtExpiredOrExpiring('test-token'), false, 'opaque test-token must return false');
  assert.equal(isJwtExpiredOrExpiring(null), true, 'null token must return true');
  assert.equal(isJwtExpiredOrExpiring(undefined), true, 'undefined token must return true');
  assert.equal(isJwtExpiredOrExpiring(''), true, 'empty token must return true');
});

test('fetchWithAuth intercepts 401 TOKEN_EXPIRED, refreshes single-flight via /api/auth/refresh, updates localStorage, notifies onAuthStateChange, and succeeds on retry', async () => {
  const api = await apiPromise;
  const { fetchWithAuth, tokenStorage, onAuthStateChange, auth, __test } = api;

  tokenStorage.clear();
  __test.resetRefreshState();

  const nowSec = Math.floor(Date.now() / 1000);
  // Token looks non-expired locally (e.g. server clock skew / revoked generation) so first call hits 401
  const initialToken = makeJwt({ sub: 'usr_founder', exp: nowSec + 600 });
  const refreshedToken = makeJwt({ sub: 'usr_founder', exp: nowSec + 900 });
  const user: User = { id: 'usr_founder', email: 'founder@aiwholesail.com', fullName: 'Founder' };

  tokenStorage.setUser(user);
  tokenStorage.setAccessToken(initialToken);
  tokenStorage.setRefreshToken('rt_gen_1');

  const authEvents: Array<{ user: User | null; accessToken: string | null }> = [];
  const unsubscribe = onAuthStateChange((u) => {
    authEvents.push({
      user: u,
      accessToken: u ? auth.getSession()?.access_token ?? null : null,
    });
  });

  const originalFetch = globalThis.fetch;
  const seenCalls: Array<{ url: string; authHeader: string | null }> = [];
  let agentEndpointAttempts = 0;
  let refreshEndpointAttempts = 0;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input.toString();
    const headers = new Headers(init?.headers || {});
    seenCalls.push({ url, authHeader: headers.get('Authorization') });

    if (url.endsWith('/api/auth/refresh')) {
      refreshEndpointAttempts += 1;
      const parsedBody = JSON.parse(String(init?.body || '{}'));
      assert.equal(parsedBody.refreshToken, 'rt_gen_1');
      return new Response(
        JSON.stringify({
          accessToken: refreshedToken,
          refreshToken: 'rt_gen_2',
          expiresIn: '15m',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (url.endsWith('/api/ai/agent/context-summary')) {
      agentEndpointAttempts += 1;
      if (agentEndpointAttempts === 1) {
        return new Response(
          JSON.stringify({ error: 'Token expired', code: 'TOKEN_EXPIRED' }),
          { status: 401, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({ pipelineCount: 14, buyersCount: 9, providerConnected: true }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    throw new Error(`Unexpected fetch URL in test: ${url}`);
  }) as typeof fetch;

  try {
    const res = await fetchWithAuth('http://127.0.0.1:3203/api/ai/agent/context-summary');
    assert.equal(res.status, 200, 'retried request must succeed with 200');
    const data = await res.json();
    assert.equal(data.pipelineCount, 14);
    assert.equal(data.providerConnected, true);

    assert.equal(refreshEndpointAttempts, 1, 'must call /api/auth/refresh once');
    assert.equal(agentEndpointAttempts, 2, 'must retry target endpoint once after refresh');

    // Verify headers sent before vs after refresh
    assert.equal(seenCalls[0].authHeader, `Bearer ${initialToken}`);
    assert.equal(seenCalls[2].authHeader, `Bearer ${refreshedToken}`);

    // Verify localStorage updated with rotated tokens
    assert.equal(tokenStorage.getAccessToken(), refreshedToken);
    assert.equal(tokenStorage.getRefreshToken(), 'rt_gen_2');

    // Verify onAuthStateChange notified AuthContext with updated session token
    assert.equal(authEvents.length, 2, 'initial mount + post-refresh notification');
    assert.equal(authEvents[1].user?.id, 'usr_founder');
    assert.equal(authEvents[1].accessToken, refreshedToken);
  } finally {
    globalThis.fetch = originalFetch;
    unsubscribe();
    tokenStorage.clear();
    __test.resetRefreshState();
  }
});

test('fetchWithAuth proactively refreshes an expired JWT before sending the initial request and clears zombie state if refresh fails', async () => {
  const api = await apiPromise;
  const { fetchWithAuth, tokenStorage, onAuthStateChange, __test } = api;

  tokenStorage.clear();
  __test.resetRefreshState();

  const nowSec = Math.floor(Date.now() / 1000);
  const expiredToken = makeJwt({ sub: 'usr_founder', exp: nowSec - 120 });
  const freshToken = makeJwt({ sub: 'usr_founder', exp: nowSec + 900 });
  const user: User = { id: 'usr_founder', email: 'founder@aiwholesail.com' };

  tokenStorage.setUser(user);
  tokenStorage.setAccessToken(expiredToken);
  tokenStorage.setRefreshToken('rt_valid');

  const originalFetch = globalThis.fetch;
  let targetCalls = 0;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input.toString();
    const headers = new Headers(init?.headers || {});

    if (url.endsWith('/api/auth/refresh')) {
      return new Response(
        JSON.stringify({ accessToken: freshToken, refreshToken: 'rt_rotated', expiresIn: '15m' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    targetCalls += 1;
    assert.equal(headers.get('Authorization'), `Bearer ${freshToken}`, 'first target call must already carry refreshed token');
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as typeof fetch;

  try {
    const res = await fetchWithAuth('http://127.0.0.1:3203/api/ai/agent/monitors');
    assert.equal(res.status, 200);
    assert.equal(targetCalls, 1, 'proactive refresh avoids wasted 401 round-trip');
    assert.equal(tokenStorage.getAccessToken(), freshToken);
  } finally {
    globalThis.fetch = originalFetch;
    tokenStorage.clear();
    __test.resetRefreshState();
  }

  // Unrecoverable 401 when refresh fails -> clears storage & emits null user
  tokenStorage.setUser(user);
  tokenStorage.setAccessToken('test-token');
  tokenStorage.setRefreshToken('rt_revoked');

  const observedUsers: Array<User | null> = [];
  const unsubscribe = onAuthStateChange((u) => observedUsers.push(u));

  globalThis.fetch = (async (input: RequestInfo | URL): Promise<Response> => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.endsWith('/api/auth/refresh')) {
      return new Response(JSON.stringify({ error: 'Invalid refresh token' }), { status: 401 });
    }
    return new Response(JSON.stringify({ error: 'Token expired', code: 'TOKEN_EXPIRED' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const res = await fetchWithAuth('http://127.0.0.1:3203/api/ai/agent/chat');
    assert.equal(res.status, 401);
    assert.equal(tokenStorage.getAccessToken(), null);
    assert.equal(tokenStorage.getRefreshToken(), null);
    assert.equal(tokenStorage.getUser(), null);
    assert.equal(observedUsers[observedUsers.length - 1], null);
  } finally {
    globalThis.fetch = originalFetch;
    unsubscribe();
    tokenStorage.clear();
    __test.resetRefreshState();
  }
});

test('AuthContext.tsx proactively refreshes expiring tokens on mount, window focus, and visibilitychange', () => {
  const authContextSrc = fs.readFileSync(
    path.resolve(REPO_ROOT, 'src/contexts/AuthContext.tsx'),
    'utf8',
  );
  assert.match(authContextSrc, /isJwtExpiredOrExpiring\(tokenStorage\.getAccessToken\(\),\s*120\)/);
  assert.match(authContextSrc, /ensureFreshAccessToken/);
  assert.match(authContextSrc, /addEventListener\(['"]focus['"]/);
  assert.match(authContextSrc, /addEventListener\(['"]visibilitychange['"]/);
  assert.match(authContextSrc, /visibilityState\s*===\s*['"]visible['"]/);
});
