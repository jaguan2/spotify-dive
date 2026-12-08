export const SCOPES = 'user-top-read';
export const redirectUri = () => location.origin + location.pathname;
export function validateCallback(params, pending, now = Date.now()) {
  if (!pending || !params.get('state') || params.get('state') !== pending.state || now - pending.created > 600000 || pending.created > now) throw new Error('Spotify sign-in expired or could not be verified. Please connect again.');
  if (params.has('error')) throw new Error('Spotify access was declined. You can connect again or import JSON.');
  if (!params.get('code')) throw new Error('Spotify did not return an authorization code.');
}
export async function authorize(clientId) {
  if (!/^[a-f0-9]{32}$/i.test(clientId)) throw new Error('Enter the 32-character Client ID from your Spotify developer dashboard.');
  const random = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('');
  const verifier = random(), state = random();
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const challenge = btoa(String.fromCharCode(...new Uint8Array(hash))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  sessionStorage.setItem('wg-pending', JSON.stringify({ verifier, state, clientId, redirect: redirectUri(), created: Date.now() }));
  const url = new URL('https://accounts.spotify.com/authorize');
  url.search = new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: redirectUri(), scope: SCOPES, state, code_challenge_method: 'S256', code_challenge: challenge });
  location.assign(url);
}
async function tokenRequest(body) {
  const response = await fetch('https://accounts.spotify.com/api/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) });
  if (!response.ok) throw new Error('Spotify could not complete sign-in. Check your Client ID and exact redirect URI, then connect again.');
  return response.json();
}
export async function finishAuthorization() {
  const params = new URLSearchParams(location.search);
  if (!params.has('code') && !params.has('error')) return false;
  history.replaceState({}, '', location.pathname);
  let pending;
  try { pending = JSON.parse(sessionStorage.getItem('wg-pending')); } catch {}
  sessionStorage.removeItem('wg-pending');
  validateCallback(params, pending);
  const result = await tokenRequest({ grant_type: 'authorization_code', code: params.get('code'), redirect_uri: pending.redirect, client_id: pending.clientId, code_verifier: pending.verifier });
  sessionStorage.setItem('wg-token', JSON.stringify({ ...result, clientId: pending.clientId, expires: Date.now() + result.expires_in * 1000 }));
  return true;
}
export function isConnected() { try { return Boolean(sessionStorage.getItem('wg-token')); } catch { return false; } }
export function readSnapshots() {
  try {
    const saved = JSON.parse(localStorage.getItem('wg-snapshots') || '[]');
    return Array.isArray(saved) ? saved.filter(s => s && typeof s.date === 'string' && Number.isFinite(Date.parse(s.date)) && ['short_term', 'medium_term', 'long_term'].includes(s.timeRange) && ['artists', 'tracks'].every(key => Array.isArray(s[key]) && s[key].every(item => item && typeof item.id === 'string' && typeof item.name === 'string'))) : [];
  } catch { return []; }
}
export function disconnect() { sessionStorage.removeItem('wg-token'); sessionStorage.removeItem('wg-pending'); localStorage.removeItem('wg-snapshots'); }
let refreshInFlight;
export async function api(path, retried = false) {
  let token;
  try { token = JSON.parse(sessionStorage.getItem('wg-token')); } catch {}
  if (!token) throw new Error('Connect with Spotify first.');
  if (Date.now() >= token.expires - 30000) {
    if (!token.refresh_token) throw new Error('Your Spotify session expired. Please connect again.');
    if (!refreshInFlight) {
      refreshInFlight = tokenRequest({ grant_type: 'refresh_token', refresh_token: token.refresh_token, client_id: token.clientId }).then(refreshed => {
        const updated = { ...token, ...refreshed, expires: Date.now() + refreshed.expires_in * 1000 };
        sessionStorage.setItem('wg-token', JSON.stringify(updated));
        return updated;
      }).finally(() => { refreshInFlight = undefined; });
    }
    token = await refreshInFlight;
  }
  const response = await fetch('https://api.spotify.com/v1/' + path, { headers: { Authorization: 'Bearer ' + token.access_token } });
  if (response.status === 401 && !retried) {
    sessionStorage.setItem('wg-token', JSON.stringify({ ...token, expires: 0 }));
    return api(path, true);
  }
  if (response.status === 403) throw new Error('Spotify denied API access. Add your Spotify account under Users and Access in the developer dashboard and check that the app owner has Premium. JSON import is available below.');
  if (response.status === 429) throw new Error(`Spotify's request limit was reached. Try again after ${response.headers.get('Retry-After') || 'a few'} seconds, or import JSON.`);
  if (!response.ok) throw new Error(`Spotify returned an error (${response.status}). Try connecting again or use JSON import.`);
  return response.json();
}
export async function captureRankings(timeRange) {
  const [artists, tracks] = await Promise.all([api(`me/top/artists?limit=50&time_range=${timeRange}`), api(`me/top/tracks?limit=50&time_range=${timeRange}`)]);
  const snapshot = { date: new Date().toISOString(), timeRange, artists: artists.items.map(a => ({ id: a.id, name: a.name, url: a.external_urls?.spotify })), tracks: tracks.items.map(t => ({ id: t.id, name: t.name, artist: t.artists.map(a => a.name).join(', '), url: t.external_urls?.spotify })) };
  const saved = readSnapshots().filter(s => !(s.date.slice(0, 10) === snapshot.date.slice(0, 10) && s.timeRange === timeRange));
  try { localStorage.setItem('wg-snapshots', JSON.stringify([...saved, snapshot].slice(-365))); snapshot.savedLocally = true; }
  catch { snapshot.savedLocally = false; }
  return snapshot;
}
