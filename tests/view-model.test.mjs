import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseSource, snapshotPair, rankingRows, initialWindow } from '../dist/view-model.js';
const item = id => ({ id, name: id });
const snapshot = (date, ids, timeRange = 'short_term') => ({ date, timeRange, artists: ids.map(item), tracks: [...ids].reverse().map(item) });
test('connected and cached accounts open Spotify rather than demo totals', () => {
  assert.equal(chooseSource({ connected: true, hasHistory: true }), 'spotify');
  assert.equal(chooseSource({ hasSnapshot: true, hasHistory: true }), 'spotify');
  assert.equal(chooseSource({}), 'spotify');
  assert.equal(chooseSource({ hasHistory: true }), 'import');
});
test('explicit source choices persist without opening a missing history dataset', () => {
  assert.equal(chooseSource({ connected: true, preferred: 'demo' }), 'demo');
  assert.equal(chooseSource({ connected: true, preferred: 'import', hasHistory: true }), 'import');
  assert.equal(chooseSource({ connected: true, preferred: 'import' }), 'spotify');
});
test('snapshot comparisons stay within one window and compare different UTC days', () => {
  const old = snapshot('2026-12-07T20:00:00Z', ['A', 'B']);
  const sameDay = snapshot('2026-12-08T08:00:00Z', ['A', 'B']);
  const current = snapshot('2026-12-08T12:00:00Z', ['B', 'A']);
  const otherWindow = snapshot('2026-12-08T13:00:00Z', ['C'], 'long_term');
  assert.deepEqual(snapshotPair([old, sameDay, current, otherWindow], 'short_term'), { current, previous: old });
  assert.equal(snapshotPair([otherWindow], 'short_term').current, null);
});
test('ranking movement uses positions, handles new entries, and keeps artists and tracks separate', () => {
  const old = snapshot('2026-12-07T12:00:00Z', ['A', 'B', 'C']);
  const current = snapshot('2026-12-08T12:00:00Z', ['B', 'D', 'A']);
  assert.deepEqual(rankingRows(current, old, 'artists').map(x => x.change), [1, 'new', -2]);
  assert.equal(rankingRows(current, null, 'tracks')[0].name, 'A');
  assert.equal(rankingRows(current, null, 'tracks')[0].change, null);
  assert.deepEqual(rankingRows(null, null, 'artists'), []);
});
test('a saved ranking window restores and cached-only accounts choose an available window', () => {
  const saved = [snapshot('2026-12-08', ['A'], 'medium_term')];
  assert.equal(initialWindow(saved), 'medium_term');
  assert.equal(initialWindow(saved, 'long_term'), 'long_term');
  assert.equal(initialWindow([], 'invalid'), 'short_term');
});
