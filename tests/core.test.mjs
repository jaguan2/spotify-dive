import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRecords, mergeEvents, makeFrames, validateGenreMap } from '../dist/core.js';
const extended = (ts, artist, ms, extra = {}) => ({ ts, master_metadata_album_artist_name: artist, master_metadata_track_name: 'Track', ms_played: ms, ...extra });
test('normalizes both export formats, treats account timestamps as UTC, and drops sensitive fields', () => {
  const { events, report } = normalizeRecords([
    extended('2026-01-01T12:00:00Z', 'A', 60000, { ip_addr: 'sensitive', username: 'sensitive', spotify_track_uri: 'spotify:track:abc', incognito_mode: true }),
    { endTime: '2026-01-01 12:00', artistName: 'B', trackName: 'Song', msPlayed: 30000 },
    { ts: '2026-01-01T12:00:00Z', episode_name: 'Podcast', ms_played: 60000 },
    extended('invalid', 'A', 200), extended('2026-01-01', 'A', -10), null
  ]);
  assert.deepEqual(report, { read: 6, accepted: 2, nonMusic: 1, invalid: 3 });
  assert.equal(events[0].time, events[1].time);
  assert.equal(events[0].private, true);
  assert.equal(events[0].uri, 'spotify:track:abc');
  assert.equal('ip_addr' in events[0], false);
  assert.equal(JSON.stringify(events).includes('sensitive'), false);
});
test('merging exports is idempotent and preserves identical repeat events within a file', () => {
  const row = extended('2026-01-01T12:00:00Z', 'A', 60000);
  const a = normalizeRecords([row, row]).events;
  const b = normalizeRecords([row, row, extended('2026-01-02T12:00:00Z', 'B', 40000)]).events;
  const merged = mergeEvents(a, b);
  assert.equal(merged.events.length, 3);
  assert.equal(merged.duplicates, 2);
  assert.equal(mergeEvents(merged.events, b).events.length, 3);
});
test('rolling windows allow a new artist to overtake an old favorite, while cumulative retains past listens', () => {
  const events = normalizeRecords([extended('2026-01-01T12:00:00Z', 'A', 120000), extended('2026-02-20T12:00:00Z', 'B', 60000)]).events;
  const options = { start: Date.parse('2026-01-01'), end: Date.parse('2026-02-28T23:59:59Z') };
  assert.deepEqual(makeFrames(events, { ...options, mode: 'rolling' }).at(-1).items.map(x => x.name), ['B']);
  assert.deepEqual(makeFrames(events, { ...options, mode: 'cumulative' }).at(-1).items.map(x => x.name), ['A', 'B']);
});
test('play threshold, private-session filtering, and genre allocation keep totals correct', () => {
  const events = normalizeRecords([extended('2026-01-01T12:00:00Z', 'A', 30000), extended('2026-01-02T12:00:00Z', 'A', 30001), extended('2026-01-03T12:00:00Z', 'B', 90000, { incognito_mode: true })]).events;
  const options = { mode: 'cumulative', start: events[0].time, end: events.at(-1).time };
  assert.equal(makeFrames(events, { ...options, metric: 'plays', includePrivate: false }).at(-1).items[0].value, 1);
  const items = makeFrames(events, { ...options, dimension: 'genres', genres: { A: ['Pop', 'Electronic'] } }).at(-1).items;
  assert.equal(items.find(x => x.name === 'Unclassified').value, 1.5);
  assert.ok(Math.abs(items.reduce((n, x) => n + x.value, 0) - 150001 / 60000) < 1e-9);
});
test('empty ranges, invalid ranges, and genre-map validation', () => {
  assert.deepEqual(makeFrames([]), []);
  const events = normalizeRecords([extended('2026-01-01T12:00:00Z', 'A', 60000)]).events;
  assert.equal(makeFrames(events, { start: Date.parse('2026-02-01'), end: Date.parse('2026-02-02') }).every(f => !f.items.length), true);
  assert.throws(() => makeFrames(events, { start: 2, end: 1 }), /start date/);
  assert.throws(() => validateGenreMap({ A: 'Pop' }), /array/);
  assert.deepEqual(validateGenreMap({ A: ['Pop', 'Pop', ' R&B '] }).A, ['Pop', 'R&B']);
  const inheritedName = normalizeRecords([extended('2026-01-01T12:00:00Z', 'constructor', 60000)]).events;
  assert.equal(makeFrames(inheritedName, { dimension: 'genres' }).at(-1).items[0].name, 'Unclassified');
});
