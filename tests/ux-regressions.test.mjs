import test from 'node:test';
import assert from 'node:assert/strict';
import { makeFrames, normalizeRecords } from '../dist/core.js';
import { listeningOverview } from '../dist/insights.js';
import { lineDataRows } from '../dist/history-controls.js';

test('short listening periods retain daily changes instead of only monthly endpoints', () => {
  const rows = [
    { endTime: '2026-12-01 12:00', artistName: 'Early', trackName: 'One', msPlayed: 120000 },
    { endTime: '2026-12-03 12:00', artistName: 'Late', trackName: 'Two', msPlayed: 60000 },
  ];
  const events = normalizeRecords(rows).events;
  const frames = makeFrames(events, { start: Date.parse('2026-12-01T00:00:00Z'), end: Date.parse('2026-12-03T23:59:59.999Z'), mode: 'cumulative' });
  assert.equal(frames.length, 4);
  assert.equal(frames[0].items.length, 0);
  assert.deepEqual(frames[1].items.map(item => item.name), ['Early']);
  assert.deepEqual(frames[2].items.map(item => item.name), ['Early']);
  assert.deepEqual(frames[3].items.map(item => item.name), ['Early', 'Late']);
  assert.equal(frames.at(-1).items.reduce((sum, item) => sum + item.value, 0), 3);
});

test('baseline and day-end observations keep distinct timestamps for table and export fidelity', () => {
  const start = Date.parse('2026-12-01T00:00:00Z'), end = Date.parse('2026-12-01T23:59:59.999Z');
  const rows = lineDataRows({ times: [start, end], series: [{ id: 'A', name: 'A', values: [0, 2] }] });
  assert.notEqual(new Date(rows[0].time).toISOString(), new Date(rows[1].time).toISOString());
  assert.deepEqual(rows.map(row => row.value), [0, 2]);
});

test('minutes sorting includes short listens and zero-duration records do not inflate library totals', () => {
  const events = normalizeRecords([
    { endTime: '2026-12-01 12:00', artistName: 'Long', trackName: 'One', msPlayed: 120000 },
    { endTime: '2026-12-01 12:01', artistName: 'Short', trackName: 'Two', msPlayed: 10000 },
    { endTime: '2026-12-01 12:02', artistName: 'Skipped', trackName: 'Three', msPlayed: 0 },
  ]).events;
  const plays = listeningOverview(events, { timeZone: 'UTC' });
  const minutes = listeningOverview(events, { timeZone: 'UTC', metric: 'minutes' });
  assert.deepEqual(plays.artists.map(item => item.name), ['Long']);
  assert.deepEqual(minutes.artists.map(item => item.name), ['Long', 'Short']);
  assert.equal(minutes.artistCount, 2);
  assert.equal(minutes.trackCount, 2);
  assert.equal(minutes.eventCount, 2);
  assert.equal(minutes.plays, 1);
});

test('long histories retain bounded monthly sampling', () => {
  const events = [{ time: Date.parse('2025-01-01T12:00:00Z'), ms: 60000, artist: 'A', track: 'One', uri: '', private: false }];
  const frames = makeFrames(events, { start: Date.parse('2025-01-01T00:00:00Z'), end: Date.parse('2026-12-31T23:59:59.999Z') });
  assert.equal(frames.length, 25);
  assert.equal(new Date(frames[1].time).toISOString(), '2025-01-31T23:59:59.999Z');
});
