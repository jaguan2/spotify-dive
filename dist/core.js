export function normalizeRecords(rows) {
  if (!Array.isArray(rows)) throw new Error('Expected a JSON array of Spotify listening events.');
  const report = { read: rows.length, accepted: 0, nonMusic: 0, invalid: 0 };
  const occurrences = new Map();
  const events = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') { report.invalid++; continue; }
    const extended = Object.hasOwn(row, 'ts');
    const track = extended ? row.master_metadata_track_name : row.trackName;
    const artist = extended ? row.master_metadata_album_artist_name : row.artistName;
    if (!track || !artist) { report.nonMusic++; continue; }
    let stamp = extended ? row.ts : row.endTime;
    // Account-data exports express these timestamps in UTC without an offset.
    if (typeof stamp === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(stamp)) stamp = stamp.replace(' ', 'T') + ':00Z';
    const time = Date.parse(stamp);
    const ms = extended ? row.ms_played : row.msPlayed;
    if (!Number.isFinite(time) || typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) { report.invalid++; continue; }
    const uri = typeof row.spotify_track_uri === 'string' ? row.spotify_track_uri : '';
    const fingerprint = JSON.stringify([time, ms, uri, String(artist), String(track), Boolean(row.incognito_mode)]);
    const occurrence = (occurrences.get(fingerprint) || 0) + 1;
    occurrences.set(fingerprint, occurrence);
    events.push({ key: fingerprint + '#' + occurrence, time, ms, track: String(track), artist: String(artist), uri, private: Boolean(row.incognito_mode) });
    report.accepted++;
  }
  return { events, report };
}

// Preserve repeated identical events within a file; avoid counting overlapping files twice.
export function mergeEvents(existing, incoming) {
  const map = new Map(existing.map(event => [event.key, event]));
  let duplicates = 0;
  for (const event of incoming) {
    if (map.has(event.key)) duplicates++;
    else map.set(event.key, event);
  }
  return { events: [...map.values()].sort((a, b) => a.time - b.time), duplicates };
}

export function validateGenreMap(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Use an object mapping artist names to genre arrays.');
  const result = Object.create(null);
  for (const [artist, genres] of Object.entries(value)) {
    if (!Array.isArray(genres) || genres.some(g => typeof g !== 'string' || !g.trim())) throw new Error('Each artist must map to an array of non-empty genre names.');
    result[artist] = [...new Set(genres.map(g => g.trim()))];
  }
  return result;
}

export function makeFrames(events, { dimension = 'artists', metric = 'minutes', mode = 'rolling', start, end, genres = {}, includePrivate = true } = {}) {
  if (!events.length) return [];
  const from = start ?? events[0].time;
  const until = end ?? events.at(-1).time;
  if (from > until) throw new Error('The start date must be before the end date.');
  const selected = events.filter(e => e.time >= from && e.time <= until && (includePrivate || !e.private));

  const dates = [from];
  if (until - from <= 93 * 86400000) {
    let boundary = Math.floor(from / 86400000) * 86400000 + 86400000 - 1;
    while (boundary < until) { if (boundary > from) dates.push(boundary); boundary += 86400000; }
  } else {
    const first = new Date(from);
    let boundary = Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 1) - 1;
    while (boundary < until && dates.length < 1200) {
      if (boundary > from) dates.push(boundary);
      const next = new Date(boundary + 1);
      boundary = Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 1) - 1;
    }
  }
  if (until > from) dates.push(until);
  let right = 0, left = 0;
  const totals = new Map();
  function alter(event, sign) {
    const amount = metric === 'plays' ? (event.ms > 30000 ? 1 : 0) : event.ms / 60000;
    const tags = Array.isArray(genres[event.artist]) ? genres[event.artist] : [];
    const entries = dimension === 'artists' ? [[event.artist, event.artist]] : dimension === 'tracks' ? [[event.uri || JSON.stringify([event.artist, event.track]), event.track + ' · ' + event.artist]] : (tags.length ? tags : ['Unclassified']).map(g => [g, g]);
    for (const [id, name] of entries) {
      const previous = totals.get(id) || { id, name, value: 0 };
      const weight = dimension === 'genres' ? 1 / entries.length : 1;
      totals.set(id, { ...previous, value: previous.value + amount * weight * sign });
    }
  }
  return dates.map(time => {
    while (right < selected.length && selected[right].time <= time) alter(selected[right++], 1);
    const lower = Math.max(from, time - 30 * 86400000);
    // Keep the chosen start boundary until it actually leaves the 30-day window.
    if (mode === 'rolling' && lower > from) while (left < right && selected[left].time <= lower) alter(selected[left++], -1);
    const items = [...totals.values()].filter(x => x.value > 1e-8).sort((a, b) => b.value - a.value || a.id.localeCompare(b.id));
    return { time, items };
  });
}

export const DEMO_GENRES = { 'SZA': ['R&B'], 'Kendrick Lamar': ['Hip hop'], 'Charli xcx': ['Pop', 'Electronic'], 'Billie Eilish': ['Pop'], 'Fred again..': ['Electronic'], 'Bad Bunny': ['Latin'], 'The Marías': ['Indie'], 'Tyler, The Creator': ['Hip hop'], 'Chappell Roan': ['Pop'], 'Khruangbin': ['Indie', 'Soul'], 'RAYE': ['R&B', 'Soul'], 'Fontaines D.C.': ['Rock'] };
export function demoEvents() {
  const artists = Object.keys(DEMO_GENRES);
  const tracks = ['Saturn', 'luther', '360', 'BIRDS OF A FEATHER', 'adore u', 'DtMF', 'No One Noticed', 'See You Again', 'Pink Pony Club', 'May Ninth', 'Escapism.', 'Starburster'];
  let seed = 71;
  const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const rows = [];
  for (let day = 0; day < 334; day++) {
    for (let play = 0; play < 55; play++) {
      const season = Math.floor(day / 47);
      const index = random() < 0.58 ? (season + Math.floor(random() * 4)) % artists.length : Math.floor(random() * artists.length);
      rows.push({ ts: new Date(Date.UTC(2026, 0, 1) + day * 86400000 + play * 600000).toISOString(), ms_played: Math.round(45000 + random() * 210000), master_metadata_album_artist_name: artists[index], master_metadata_track_name: tracks[index], spotify_track_uri: '', incognito_mode: false });
    }
  }
  return normalizeRecords(rows).events;
}
