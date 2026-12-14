import test from 'node:test';
import assert from 'node:assert/strict';
import { listeningOverview } from '../dist/insights.js';

const event = (time, artist = 'A', track = 'Song', ms = 60000, extra = {}) => ({ time: Date.parse(time), artist, track, ms, uri: '', private: false, ...extra });

test('most played uses qualifying plays, keeps recordings distinct, and includes short listens in minutes', () => {
  const model = listeningOverview([
    event('2026-12-07T12:00:00Z', 'A', 'Song', 30000),
    event('2026-12-07T12:01:00Z', 'B', 'Song', 120000),
    event('2026-12-07T12:02:00Z', 'A', 'Song'),
    event('2026-12-07T12:03:00Z', 'A', 'Song'),
    event('2026-12-07T12:04:00Z', 'A', 'Song', 60000, { uri: 'spotify:track:other' }),
  ], { timeZone: 'UTC' });
  assert.equal(model.plays, 4);
  assert.equal(model.minutes, 5.5);
  assert.equal(model.artists[0].name, 'A');
  assert.equal(model.artists[0].plays, 3);
  assert.equal(model.artists[0].minutes, 3.5);
  assert.equal(model.tracks.length, 3);
  assert.equal(model.trackCount, 3);
});

test('activity uses local end-time hour, weekday and date across midnight and DST', () => {
  const model = listeningOverview([
    event('2026-12-07T02:00:00Z'), // Sunday 9pm in New York
    event('2026-12-07T05:30:00Z', 'A', 'Song', 120000), // Monday 12:30am
    event('2026-11-01T05:30:00Z'), // 1:30am before DST ends
    event('2026-11-01T06:30:00Z'), // repeated 1:30am
  ], { timeZone: 'America/New_York' });
  assert.equal(model.hours[21].minutes, 1);
  assert.equal(model.hours[0].minutes, 2);
  assert.equal(model.hours[1].minutes, 2);
  assert.equal(model.days.find(day => day.name === 'Sun').minutes, 3);
  assert.equal(model.days.find(day => day.name === 'Mon').minutes, 2);
  assert.equal(model.activeDays, 3);
  assert.equal(model.peakDay.name, 'Sun');
});

test('date and privacy filters apply to every overview total; zero-duration events create no activity', () => {
  const model = listeningOverview([
    event('2026-12-06T12:00:00Z'),
    event('2026-12-07T12:00:00Z'),
    event('2026-12-07T14:00:00Z', 'Private', 'Secret', 120000, { private: true }),
    event('2026-12-07T18:00:00Z', 'Skipped', 'Skipped', 0),
    event('2026-12-08T12:00:00Z'),
  ], { start: Date.parse('2026-12-07T00:00:00Z'), end: Date.parse('2026-12-07T23:59:59Z'), includePrivate: false, timeZone: 'UTC' });
  assert.equal(model.plays, 1);
  assert.equal(model.minutes, 1);
  assert.equal(model.artistCount, 1);
  assert.equal(model.activeDays, 1);
  assert.equal(model.peakHour.hour, 12);
  assert.equal(model.genres[0].name, 'Unclassified');
});

test('genre minutes split across unique tags, preserve unclassified listening, and sum to total', () => {
  const model = listeningOverview([
    event('2026-12-07T12:00:00Z', 'A', 'One', 120000),
    event('2026-12-07T12:02:00Z', 'B', 'Two', 60000),
  ], { genres: { A: ['Pop', 'Soul', 'Pop'] }, timeZone: 'UTC' });
  assert.equal(model.classifiedMinutes, 2);
  assert.equal(model.genres.length, 3);
  assert.equal(model.genres.reduce((sum, item) => sum + item.minutes, 0), model.minutes);
  assert.ok(model.genres.every(item => item.minutes === 1));
});

test('empty ranges and short-only listening do not invent favorites or activity peaks', () => {
  const empty = listeningOverview([], { timeZone: 'UTC' });
  assert.equal(empty.peakHour, null);
  assert.equal(empty.peakDay, null);
  assert.equal(empty.activeDays, 0);
  assert.deepEqual(empty.artists, []);
  const short = listeningOverview([event('2026-12-07T12:00:00Z', 'A', 'Song', 10000)], { timeZone: 'UTC' });
  assert.equal(short.plays, 0);
  assert.deepEqual(short.tracks, []);
  assert.equal(short.peakHour.hour, 12);
});
