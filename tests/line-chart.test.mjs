import test from 'node:test';
import assert from 'node:assert/strict';
import { historyLines, rankingLines, nearestTimeIndex } from '../dist/line-chart.js';
const item = (id, value) => ({ id, name: id, value });
const snapshot = (date, artists, timeRange = 'short_term', tracks = []) => ({ date, timeRange, artists: artists.map(id => ({ id, name: id })), tracks: tracks.map(id => ({ id, name: id, artist: 'Artist' })) });

test('history lines keep early favorites and show zero when listening drops out of a rolling window', () => {
  const frames = [{ time: 1, items: [item('Early', 100), item('Steady', 10)] }, { time: 2, items: [item('Late', 70), item('Steady', 20)] }];
  const model = historyLines(frames, 2);
  assert.deepEqual(model.series.map(s => s.name), ['Early', 'Late']);
  assert.deepEqual(model.series[0].values, [100, 0]);
  assert.deepEqual(model.series[1].values, [0, 70]);
  assert.deepEqual(model.times, [1, 2]);
  assert.equal(frames[0].items.length, 2);
});
test('ranking lines compare one window and one observation per UTC day using actual positions', () => {
  const snapshots = [snapshot('2026-12-07T08:00:00Z', ['A', 'B']), snapshot('2026-12-08T08:00:00Z', ['A', 'B']), snapshot('2026-12-08T18:00:00Z', ['B', 'A']), snapshot('2026-12-08T19:00:00Z', ['C'], 'long_term')];
  const model = rankingLines(snapshots, 'short_term', 'artists');
  assert.equal(model.kind, 'rank');
  assert.deepEqual(model.times, [Date.parse('2026-12-07T08:00:00Z'), Date.parse('2026-12-08T18:00:00Z')]);
  assert.deepEqual(model.series.find(s => s.id === 'B').values, [2, 1]);
  assert.deepEqual(model.series.find(s => s.id === 'A').values, [1, 2]);
});
test('items missing from a saved ranking remain unknown rather than being assigned zero plays or a made-up rank', () => {
  const model = rankingLines([snapshot('2026-12-06', ['A']), snapshot('2026-12-07', ['B']), snapshot('2026-12-08', ['A'])], 'short_term', 'artists');
  assert.deepEqual(model.series[0].values, [1, null, 1]);
});
test('one saved day produces points with no fabricated earlier history and tracks have distinct artist labels', () => {
  const model = rankingLines([snapshot('2026-12-08T12:00:00Z', ['A'], 'short_term', ['Song'])], 'short_term', 'tracks');
  assert.equal(model.times.length, 1);
  assert.equal(model.series[0].name, 'Song · Artist');
  assert.deepEqual(model.series[0].values, [1]);
  assert.deepEqual(historyLines([]).series, []);
  assert.deepEqual(rankingLines([], 'short_term', 'artists').times, []);
});
test('inspection selects the nearest observed date across uneven time gaps', () => {
  assert.equal(nearestTimeIndex([], 1), -1);
  assert.equal(nearestTimeIndex([0, 1, 100], 10), 1);
  assert.equal(nearestTimeIndex([0, 1, 100], 90), 2);
  assert.equal(nearestTimeIndex([0, 10], 5), 0);
});
