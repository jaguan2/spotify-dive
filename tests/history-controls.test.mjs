import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHistoryRange, presetHistoryRange, lineDataRows, filterFavorites } from '../dist/history-controls.js';

const event = stamp => ({ time: Date.parse(stamp) });

test('date ranges include the whole UTC end day and allow same-day selection', () => {
  assert.deepEqual(parseHistoryRange('2026-12-13', '2026-12-13'), {
    start: Date.parse('2026-12-13T00:00:00.000Z'),
    end: Date.parse('2026-12-13T23:59:59.999Z'),
  });
  assert.equal(parseHistoryRange(' 2024-02-29 ', '2024-03-01').end, Date.parse('2024-03-01T23:59:59.999Z'));
});

test('missing, malformed, rollover and reversed dates fail with actionable errors', () => {
  for (const missing of ['', '  ', null, undefined]) assert.throws(() => parseHistoryRange(missing, '2026-12-13'), /Choose a start and end date/);
  for (const bad of ['2026-02-29', '2024-02-30', '2026-04-31', '2026-13-01', '2026-00-10', '2026-12-00', '2026-2-03', '12/13/2026', '2026-12-13T00:00:00Z', '0000-01-01']) {
    assert.throws(() => parseHistoryRange(bad, '2026-12-31'), /valid/);
    assert.throws(() => parseHistoryRange('2024-01-01', bad), /valid/);
  }
  assert.throws(() => parseHistoryRange('2026-12-14', '2026-12-13'), /on or before/);
  assert.throws(() => parseHistoryRange('2026-01-01', ''), /Choose/);
  assert.doesNotThrow(() => parseHistoryRange('2000-02-29', '2000-02-29'));
  assert.throws(() => parseHistoryRange('1900-02-29', '1900-03-01'), /valid/);
});

test('presets use latest observed UTC day rather than today or input ordering', () => {
  const events = [event('2025-01-02T01:00:00Z'), event('2023-03-10T23:00:00Z'), event('2024-10-01T23:00:00Z')];
  const before = structuredClone(events);
  assert.deepEqual(presetHistoryRange(events, 'all'), { startDate: '2023-03-10', endDate: '2025-01-02' });
  assert.deepEqual(presetHistoryRange(events, '30'), { startDate: '2024-12-04', endDate: '2025-01-02' });
  assert.deepEqual(presetHistoryRange(events, '90'), { startDate: '2024-10-05', endDate: '2025-01-02' });
  assert.deepEqual(presetHistoryRange(events, 'year'), { startDate: '2025-01-01', endDate: '2025-01-02' });
  assert.deepEqual(events, before);
});

test('rolling presets cross leap days inclusively and use UTC even for offset timestamps', () => {
  const events = [event('2024-03-01T00:30:00+02:00')]; // February 29 UTC
  assert.deepEqual(presetHistoryRange(events, '30'), { startDate: '2024-01-31', endDate: '2024-02-29' });
  assert.deepEqual(presetHistoryRange(events, 'year'), { startDate: '2024-01-01', endDate: '2024-02-29' });
  const range = presetHistoryRange(events, '90');
  const parsed = parseHistoryRange(range.startDate, range.endDate);
  assert.equal(parsed.end - parsed.start + 1, 90 * 86400000);
});

test('presets return blank dates for no valid events and reject unknown presets', () => {
  for (const preset of ['all', '30', '90', 'year']) {
    assert.deepEqual(presetHistoryRange([], preset), { startDate: '', endDate: '' });
    assert.deepEqual(presetHistoryRange([{ time: NaN }, { time: Infinity }, null], preset), { startDate: '', endDate: '' });
  }
  assert.throws(() => presetHistoryRange([], 'month'), /Choose/);
});

test('line rows preserve observed dates, hidden-series choices and null gaps without altering the model', () => {
  const model = { times: [3000, 1000, 2000], series: [
    { id: 'A', name: 'Artist A', values: [3, 1, null] },
    { id: 'B', name: 'Artist B', values: [0, null, 2] },
  ] };
  const before = structuredClone(model);
  assert.deepEqual(lineDataRows(model, new Set(['B'])), [
    { time: 1000, id: 'A', name: 'Artist A', value: 1 },
    { time: 2000, id: 'A', name: 'Artist A', value: null },
    { time: 3000, id: 'A', name: 'Artist A', value: 3 },
  ]);
  const all = lineDataRows(model);
  assert.equal(all.length, 6);
  assert.deepEqual(all.filter(row => row.time === 3000).map(row => row.value), [3, 0]);
  assert.equal(all.filter(row => row.value === null).length, 2);
  assert.deepEqual(lineDataRows(model, new Set(['A', 'B'])), []);
  assert.deepEqual(lineDataRows({ times: [], series: [] }), []);
  assert.deepEqual(model, before);
});

test('favorite search matches Unicode artist and track text while preserving original ranks', () => {
  const items = [
    { id: 'A', name: 'Jóga', artist: 'Björk' },
    { id: 'B', name: 'First Love', artist: '宇多田ヒカル' },
    { id: 'C', name: 'Été', artist: 'Other', rank: 99 },
  ];
  assert.deepEqual(filterFavorites(items, '  BJÖRK  ').map(item => item.rank), [1]);
  assert.deepEqual(filterFavorites(items, '宇多田').map(item => item.rank), [2]);
  assert.deepEqual(filterFavorites(items, 'E\u0301TE\u0301').map(item => item.rank), [3]);
  assert.deepEqual(filterFavorites(items, 'LOVE').map(item => item.rank), [2]);
  assert.deepEqual(filterFavorites(items, 'missing'), []);
  assert.deepEqual(filterFavorites(items, ' ').map(item => item.rank), [1, 2, 3]);
  assert.notEqual(filterFavorites(items, '')[0], items[0]);
  assert.equal(items[2].rank, 99);
});
