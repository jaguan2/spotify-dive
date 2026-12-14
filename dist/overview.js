import { listeningOverview } from './insights.js';
import { filterFavorites } from './history-controls.js';

const $ = id => document.getElementById(id);
const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const minuteNumber = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
const minutes = value => minuteNumber.format(value) + ' min';
const hourLabel = hour => `${hour % 12 || 12}${hour < 12 ? 'am' : 'pm'}`;
const hourRange = hour => `${hourLabel(hour)}–${hourLabel((hour + 1) % 24)}`;
let lastHistory = null, lastModel = null;
let favoritesModel = { artists: [], tracks: [], history: false, metric: 'plays' };
const limits = { artists: 5, tracks: 5 };
function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
export function refreshFavoriteLists() {
  const query = $('music-search').value;
  for (const kind of ['artists', 'tracks']) {
    const items = filterFavorites(favoritesModel[kind], query);
    $(kind === 'artists' ? 'artist-result-count' : 'track-result-count').textContent = number.format(items.length);
    $('favorite-' + kind).replaceChildren(...items.slice(0, limits[kind]).map(item => {
      const row = element('li', 'favorite-row');
      const rank = element('span', 'favorite-rank', String(item.rank).padStart(2, '0'));
      const label = element('div', 'favorite-label');
      label.append(element('strong', '', item.name));
      if (item.artist) label.append(element('span', '', item.artist));
      const value = element('div', 'favorite-value');
      if (favoritesModel.history) {
        const playCount = number.format(item.plays) + (item.plays === 1 ? ' play' : ' plays');
        value.append(element('strong', '', favoritesModel.metric === 'minutes' ? minutes(item.minutes) : playCount));
        value.append(element('span', '', favoritesModel.metric === 'minutes' ? playCount : minutes(item.minutes)));
      }
      row.append(rank, label, value); return row;
    }));
    if (!items.length) $('favorite-' + kind).append(element('li', 'overview-empty', query.trim() ? 'No matches. Try another artist or track.' : favoritesModel.history ? (favoritesModel.metric === 'plays' ? 'No plays longer than 30 seconds. Try sorting by minutes.' : 'No listening in this date range.') : 'No saved rankings yet.'));
    const more = $('more-' + kind);
    more.hidden = items.length <= 5;
    more.textContent = limits[kind] >= items.length ? 'Show top five' : `Show more ${kind} (${number.format(items.length - Math.min(items.length, limits[kind]))} remaining)`;
    more.onclick = () => { limits[kind] = limits[kind] >= items.length ? 5 : limits[kind] + 25; refreshFavoriteLists(); };
  }
}
function showHistory(history) {
  $('activity-overview').hidden = !history;
  $('activity-unavailable').hidden = history;
  $('taste-overview').hidden = !history;
  $('overview-import-note').hidden = history;
  $('overview-sort-label').hidden = !history;
  $('overview-title').textContent = history ? 'Your most played' : 'Your top music';
}
export function renderSpotifyOverview(snapshot, windowLabel) {
  lastHistory = null;
  showHistory(false);
  $('favorite-columns').hidden = !snapshot;
  $('music-search-label').hidden = !snapshot;
  $('overview-description').textContent = snapshot ? `${windowLabel} · Spotify affinity rankings, rather than play counts` : 'Connect Spotify to load your favorite artists and tracks.';
  favoritesModel = { artists: snapshot?.artists || [], tracks: snapshot?.tracks || [], history: false };
  refreshFavoriteLists();
}
export function renderHistoryOverview(events, options) {
  const key = [events, options.genres, options.start, options.end, options.includePrivate, options.demo, options.timeZone, options.metric];
  if (lastHistory?.every((value, index) => value === key[index])) { refreshFavoriteLists(); return lastModel; }
  const model = listeningOverview(events, options);
  lastHistory = key; lastModel = model;
  showHistory(true);
  $('favorite-columns').hidden = false; $('music-search-label').hidden = false;
  $('overview-description').textContent = `Across your selected dates · Plays count listens over 30 seconds; minutes include shorter listens.`;
  favoritesModel = { artists: model.artists, tracks: model.tracks, history: true, metric: options.metric };
  refreshFavoriteLists();
  $('activity-description').textContent = `Listening minutes grouped by recorded end time · ${model.timeZone.replaceAll('_', ' ')}`;
  $('peak-hour').textContent = model.peakHour ? hourRange(model.peakHour.hour) : 'No listening yet';
  $('peak-day').textContent = model.peakDay ? ({ Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' }[model.peakDay.name]) : 'No listening yet';
  const maxHour = Math.max(1, ...model.hours.map(item => item.minutes));
  let selectedHour = model.peakHour?.hour ?? 0;
  const buttons = [];
  function inspectHour(hour) {
    selectedHour = hour;
    buttons.forEach((button, index) => { button.setAttribute('aria-pressed', index === hour); button.tabIndex = index === hour ? 0 : -1; });
    $('hour-inspector').textContent = `${hourRange(hour)} · ${minutes(model.hours[hour].minutes)} · ${number.format(model.hours[hour].plays)} ${model.hours[hour].plays === 1 ? 'play' : 'plays'}`;
  }
  $('activity-hours').replaceChildren(...model.hours.map(item => {
    const row = element('li', 'hour-column');
    const button = element('button'); button.type = 'button';
    button.setAttribute('aria-label', `${hourRange(item.hour)}: ${minutes(item.minutes)}`);
    const bar = element('span', 'hour-bar'); bar.setAttribute('aria-hidden', 'true'); bar.style.height = `${item.minutes / maxHour * 100}%`; button.append(bar);
    button.onclick = () => inspectHour(item.hour); button.onfocus = () => inspectHour(item.hour);
    button.onkeydown = event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? 23 : (selectedHour + (event.key === 'ArrowLeft' ? 23 : 1)) % 24;
      buttons[next].focus();
    };
    buttons.push(button); row.append(button); return row;
  }));
  inspectHour(selectedHour);
  $('hour-table-body').replaceChildren(...model.hours.map(item => {
    const row = element('tr');
    for (const value of [hourRange(item.hour), number.format(item.plays), minuteNumber.format(item.minutes)]) row.append(element('td', '', value));
    return row;
  }));
  const maxDay = Math.max(1, ...model.days.map(item => item.minutes));
  $('activity-days').replaceChildren(...model.days.map(item => {
    const row = element('li', 'weekday-row');
    const track = element('span', 'overview-bar-track'), bar = element('span', 'overview-bar');
    track.setAttribute('aria-hidden', 'true'); bar.style.width = `${item.minutes / maxDay * 100}%`; track.append(bar);
    row.append(element('span', '', item.name), track, element('span', 'weekday-value', minutes(item.minutes))); return row;
  }));
  $('rotation-summary').textContent = `${number.format(model.artistCount)} artists · ${number.format(model.trackCount)} tracks · ${number.format(model.activeDays)} listening days`;
  $('rotation-detail').textContent = model.minutes ? `${Math.round(model.classifiedMinutes / model.minutes * 100)}% of your minutes have genre labels. Listening is shared equally across an artist’s genres.` : 'No listening in this period. Choose another date range to explore your music.';
  $('overview-genres').hidden = options.demo;
  $('overview-genres').textContent = model.classifiedMinutes ? 'Edit genre labels' : 'Add genre labels';
  const visible = model.genres.slice(0, 5);
  const other = model.genres.slice(5).reduce((sum, item) => sum + item.minutes, 0);
  if (other > 0) visible.push({ name: 'Other genres', minutes: other });
  $('genre-breakdown').replaceChildren(...visible.map(item => {
    const row = element('li', 'genre-row'), label = element('div', 'genre-label');
    const share = item.minutes / model.minutes * 100;
    label.append(element('span', '', item.name), element('span', '', `${share < 1 ? '<1' : Math.round(share)}%`));
    const track = element('span', 'overview-bar-track'), bar = element('span', 'overview-bar');
    track.setAttribute('aria-hidden', 'true'); bar.style.width = `${share}%`; track.append(bar); row.append(label, track); return row;
  }));
  if (model.minutes && !model.classifiedMinutes) $('genre-breakdown').replaceChildren(element('li', 'genre-empty', 'Your history has no genre labels yet. Add genres for your artists to see your listening mix here.'));
  return model;
}
