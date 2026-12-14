import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { validateCallback, authorize, finishAuthorization, api, disconnect, readSnapshots, captureRankings, cancelSpotifyRequests, isSpotifyCancellation } from '../dist/spotify.js';
const clientId = 'a'.repeat(32);
class Storage { data = new Map(); getItem(k) { return this.data.get(k) ?? null; } setItem(k, v) { this.data.set(k, String(v)); } removeItem(k) { this.data.delete(k); } }
function browser() {
  globalThis.sessionStorage = new Storage(); globalThis.localStorage = new Storage();
  globalThis.location = { origin: 'http://127.0.0.1:4173', pathname: '/', search: '', assign(url) { this.assigned = url.toString(); } };
  globalThis.history = { replaceState() {} };
  if (!globalThis.crypto) globalThis.crypto = webcrypto;
}
test('rejects missing/mismatched state and expired callbacks', () => {
  assert.throws(() => validateCallback(new URLSearchParams('code=a&state=x'), null));
  assert.throws(() => validateCallback(new URLSearchParams('code=a&state=x'), { state: 'y', created: 100 }, 100));
  assert.throws(() => validateCallback(new URLSearchParams('code=a&state=x'), { state: 'x', created: 1 }, 700000));
  assert.throws(() => validateCallback(new URLSearchParams('error=access_denied&state=x'), { state: 'x', created: 100 }, 100), /declined/);
});
test('authorization uses PKCE S256, minimal scopes, random state, and exact redirect', async () => {
  browser(); await authorize(clientId);
  const url = new URL(location.assigned), pending = JSON.parse(sessionStorage.getItem('wg-pending'));
  assert.equal(url.origin, 'https://accounts.spotify.com');
  assert.equal(url.searchParams.get('scope'), 'user-top-read');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('redirect_uri'), 'http://127.0.0.1:4173/');
  assert.equal(url.searchParams.get('state'), pending.state);
  const expected = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pending.verifier))).toString('base64url');
  assert.equal(url.searchParams.get('code_challenge'), expected);
  assert.equal(url.searchParams.has('client_secret'), false);
});
test('a forged callback never sends a token request and removes pending state', async () => {
  browser(); let requested = false; globalThis.fetch = async () => { requested = true; };
  sessionStorage.setItem('wg-pending', JSON.stringify({ state: 'right', created: Date.now() }));
  location.search = '?code=forged&state=wrong';
  await assert.rejects(finishAuthorization(), /verified/);
  assert.equal(requested, false); assert.equal(sessionStorage.getItem('wg-pending'), null);
});
test('expired token refresh preserves refresh token and API denial explains JSON fallback', async () => {
  browser(); sessionStorage.setItem('wg-token', JSON.stringify({ access_token: 'old', refresh_token: 'refresh', clientId, expires: 0 }));
  globalThis.fetch = async (url, options) => {
    if (url.includes('/api/token')) { assert.equal(options.body.get('refresh_token'), 'refresh'); return { ok: true, json: async () => ({ access_token: 'new', expires_in: 3600 }) }; }
    assert.equal(options.headers.Authorization, 'Bearer new'); return { status: 403, ok: false };
  };
  await assert.rejects(api('me/top/artists'), /JSON import/);
  assert.equal(JSON.parse(sessionStorage.getItem('wg-token')).refresh_token, 'refresh');
  localStorage.setItem('wg-snapshots', '[{}]'); disconnect();
  assert.equal(sessionStorage.getItem('wg-token'), null); assert.equal(localStorage.getItem('wg-snapshots'), null);
});
test('parallel ranking requests share one token refresh', async () => {
  browser(); let refreshes = 0;
  sessionStorage.setItem('wg-token', JSON.stringify({ access_token: 'old', refresh_token: 'refresh', clientId, expires: 0 }));
  globalThis.fetch = async url => {
    if (url.includes('/api/token')) { refreshes++; await new Promise(resolve => setTimeout(resolve, 5)); return { ok: true, json: async () => ({ access_token: 'new', expires_in: 3600 }) }; }
    return { ok: true, json: async () => ({ items: [] }) };
  };
  await Promise.all([api('me/top/artists'), api('me/top/tracks')]);
  assert.equal(refreshes, 1);
});
test('snapshot loading tolerates malformed storage without losing valid saved rankings', () => {
  browser(); localStorage.setItem('wg-snapshots', 'not json'); assert.deepEqual(readSnapshots(), []);
  const valid = { date: '2026-12-08T12:00:00Z', timeRange: 'short_term', artists: [{ id: 'A', name: 'Artist' }], tracks: [] };
  localStorage.setItem('wg-snapshots', JSON.stringify([valid, { ...valid, artists: null }, { ...valid, date: 1 }]));
  assert.deepEqual(readSnapshots(), [valid]);
});
test('fresh Spotify data remains available when persistent storage cannot save the snapshot', async () => {
  browser(); sessionStorage.setItem('wg-token', JSON.stringify({ access_token: 'test', expires: Date.now() + 3600000 }));
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ items: [] }) });
  localStorage.setItem = () => { throw new Error('Storage full'); };
  const result = await captureRankings('short_term');
  assert.equal(result.timeRange, 'short_term'); assert.equal(result.savedLocally, false); assert.deepEqual(result.artists, []);
});


test('disconnect aborts pending rankings and stale responses cannot restore cleared snapshots', async () => {
  browser();
  sessionStorage.setItem('wg-token', JSON.stringify({ access_token: 'test', expires: Date.now() + 3600000 }));
  const pending = [];
  globalThis.fetch = (url, options) => new Promise(resolve => pending.push({ resolve, signal: options.signal }));
  const result = captureRankings('short_term');
  const rejected = assert.rejects(result, error => isSpotifyCancellation(error));
  assert.equal(pending.length, 2);
  disconnect();
  assert.ok(pending.every(request => request.signal.aborted));
  // Simulate a transport that still resolves after cancellation.
  pending.forEach(request => request.resolve({ ok: true, json: async () => ({ items: [] }) }));
  await rejected;
  assert.equal(sessionStorage.getItem('wg-token'), null);
  assert.equal(localStorage.getItem('wg-snapshots'), null);
});

test('cancelled token refresh cannot restore tokens or clear a newer shared refresh', async () => {
  browser(); cancelSpotifyRequests();
  const expired = refreshToken => ({ access_token: 'expired', refresh_token: refreshToken, clientId, expires: 0 });
  sessionStorage.setItem('wg-token', JSON.stringify(expired('old-refresh')));
  const refreshes = [];
  globalThis.fetch = async (url, options) => {
    if (url.includes('/api/token')) return new Promise(resolve => refreshes.push({ resolve, signal: options.signal }));
    assert.equal(options.headers.Authorization, 'Bearer new-token');
    return { ok: true, json: async () => ({ items: [] }) };
  };
  const oldRequest = api('me/top/artists');
  const oldRejected = assert.rejects(oldRequest, error => isSpotifyCancellation(error));
  disconnect();
  assert.equal(refreshes[0].signal.aborted, true);
  sessionStorage.setItem('wg-token', JSON.stringify(expired('new-refresh')));
  const newRequest = api('me/top/artists');
  refreshes[0].resolve({ ok: true, json: async () => ({ access_token: 'old-token', expires_in: 3600 }) });
  await oldRejected;
  assert.equal(JSON.parse(sessionStorage.getItem('wg-token')).refresh_token, 'new-refresh');
  const companionRequest = api('me/top/tracks');
  assert.equal(refreshes.length, 2, 'the companion must share the new refresh');
  refreshes[1].resolve({ ok: true, json: async () => ({ access_token: 'new-token', expires_in: 3600 }) });
  await Promise.all([newRequest, companionRequest]);
  assert.equal(JSON.parse(sessionStorage.getItem('wg-token')).access_token, 'new-token');
});

test('disconnect during callback token exchange prevents a late sign-in from restoring the session', async () => {
  browser();
  sessionStorage.setItem('wg-pending', JSON.stringify({ state: 'right', created: Date.now(), redirect: 'http://127.0.0.1:4173/', clientId, verifier: 'test' }));
  location.search = '?code=valid&state=right';
  let resolveToken;
  globalThis.fetch = () => new Promise(resolve => { resolveToken = resolve; });
  const result = finishAuthorization();
  const rejected = assert.rejects(result, error => isSpotifyCancellation(error));
  disconnect();
  resolveToken({ ok: true, json: async () => ({ access_token: 'late-token', expires_in: 3600 }) });
  await rejected;
  assert.equal(sessionStorage.getItem('wg-token'), null);
});

test('invalidation guards response parsing even after network completion', async () => {
  browser(); cancelSpotifyRequests();
  sessionStorage.setItem('wg-token', JSON.stringify({ access_token: 'test', expires: Date.now() + 3600000 }));
  let startParsing, finishParsing;
  const parsing = new Promise(resolve => { startParsing = resolve; });
  globalThis.fetch = async () => ({ ok: true, json: () => { startParsing(); return new Promise(resolve => { finishParsing = resolve; }); } });
  const result = api('me/top/artists');
  const rejected = assert.rejects(result, error => isSpotifyCancellation(error));
  await parsing;
  cancelSpotifyRequests();
  finishParsing({ items: [] });
  await rejected;
});
