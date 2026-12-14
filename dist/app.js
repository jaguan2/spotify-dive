import { renderHistoryOverview, renderSpotifyOverview, refreshFavoriteLists } from './overview.js';
import { parseHistoryRange, presetHistoryRange, lineDataRows } from './history-controls.js';
import { makeFrames, demoEvents, DEMO_GENRES, validateGenreMap } from './core.js';
import { authorize, finishAuthorization, redirectUri, isConnected, disconnect, captureRankings, readSnapshots, isSpotifyCancellation } from './spotify.js';
import { chooseSource, snapshotPair, rankingRows, windowLabels, initialWindow } from './view-model.js';
import { historyLines, rankingLines, nearestTimeIndex, lineGeometry, drawLines, lightLineColors, darkLineColors } from './line-chart.js';

const $ = id => document.getElementById(id);
const integer = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
const monthFormat = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const dayFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const colors = ['#a9c96b', '#9f8acb', '#6eaaa1', '#e3aa79', '#9cadde', '#d192aa', '#c3b75d', '#77ad88', '#b5a2c4', '#8bb6bf', '#dc9276', '#88a493'];
let events = [], savedEvents = [], userGenres = {}, source = 'spotify';
let snapshots = readSnapshots(), spotifyLoading = false;
let preferredWindow; try { preferredWindow = localStorage.getItem('wg-window'); } catch {}
$('time-range').value = initialWindow(snapshots, preferredWindow);
let frames = [], dimension = 'artists', metric = 'minutes', progress = 1, playing = false, lastTick = 0, animation = 0, exporting = false;
let chartView = 'list', historyModel = historyLines([]), spotifyModel = rankingLines([], 'short_term', 'artists');
const hiddenHistory = new Set(), hiddenSpotify = new Set();
let historyFocus = null, spotifyFocus = null;
const canvas = $('chart');
const formatValue = value => (value < 10 && (metric === 'minutes' || dimension === 'genres') ? decimal : integer).format(value);
let db, importJob = null, recordingCancel = null;
let dataVersion = 0, spotifyVersion = 0, genreBusy = false, currentPage = 'overview', activeRange = null;
const sourceRanges = new Map();
let demoLibrary;
try { const page = localStorage.getItem('wg-page'); if (['overview', 'activity', 'trends'].includes(page)) currentPage = page; } catch {}
function notify(message, error = false) {
  const text = document.createElement('span'); text.textContent = message;
  const dismiss = document.createElement('button'); dismiss.type = 'button'; dismiss.className = 'notice-dismiss'; dismiss.setAttribute('aria-label', 'Dismiss notification'); dismiss.textContent = '×'; dismiss.onclick = () => { $('notice').hidden = true; };
  $('notice').replaceChildren(text, dismiss); $('notice').className = 'notice' + (error ? ' error' : ''); $('notice').hidden = false;
}
function open(id) { if (!$(id).open) $(id).showModal(); }
function close(id) { $(id).close(); }
function color(id) { let hash = 0; for (const c of id) hash = ((hash << 5) - hash + c.charCodeAt(0)) | 0; return colors[Math.abs(hash) % colors.length]; }
const utcDate = time => new Date(time).toISOString().slice(0, 10);

function selectedEvents() {
  if (!activeRange) return [];
  return events.filter(e => e.time >= activeRange.start && e.time <= activeRange.end && e.ms > 0 && ($('private').checked || !e.private));
}
function setPage(page) {
  currentPage = page;
  for (const button of document.querySelectorAll('[data-page]')) {
    if (button.dataset.page === page) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
  }
  for (const kind of ['overview', 'activity', 'trends']) $(kind + '-page').hidden = kind !== page;
  try { localStorage.setItem('wg-page', page); } catch {}
  if (source === 'spotify') $('summary-stats').hidden = page !== 'trends' || !snapshotPair(snapshots, $('time-range').value).current;
  requestAnimationFrame(() => { paint(); paintSpotify(); });
}
function syncWorkspace(snapshot = null) {
  const welcome = source === 'spotify' && !snapshot && !isConnected() && !snapshots.length && !savedEvents.length;
  $('welcome').hidden = !welcome;
  if (welcome) $('data-help').textContent = 'Your favorites, habits, and the music you keep coming back to.';
  $('workspace-nav').hidden = welcome;
  $('spotify-filters').hidden = welcome || source !== 'spotify';
  $('overview-filters').hidden = source === 'spotify';
  $('results-content').hidden = welcome || (source !== 'spotify' && !activeRange);
  $('source-status').textContent = source === 'demo' ? 'Sample data · Not your listening' : source === 'import' ? 'Imported history · On this device' : isConnected() ? 'Spotify connected' : snapshot ? 'Saved Spotify rankings' : 'Spotify not connected';
  $('source-status').dataset.demo = source === 'demo';
  setPage(currentPage);
}
function setRangePreset(preset) {
  const range = presetHistoryRange(events, preset);
  $('start').value = range.startDate; $('end').value = range.endDate;
  $('history-range').value = preset;
  update();
}
function updateChartAvailability() {
  const hasData = frames.some(frame => frame.items.length);
  const visible = chartView !== 'line' || historyModel.series.some(series => !hiddenHistory.has(series.id));
  $('play').disabled = !hasData || !visible || frames.length < 2;
  $('export').disabled = $('play').disabled || Boolean(importJob) || genreBusy;
  $('download-csv').disabled = !hasData || !visible;
  $('scrubber').disabled = !hasData || !visible;
}
function invalidateHistory(error) {
  activeRange = null; frames = []; historyModel = historyLines([]);
  $('range-error').textContent = error.message; $('range-error').hidden = false;
  $('start').setAttribute('aria-invalid', 'true'); $('end').setAttribute('aria-invalid', 'true');
  $('results-content').hidden = true;
  updateChartAvailability(); paint(); renderTable();
}

function stop() { playing = false; cancelAnimationFrame(animation); $('play').textContent = '▶'; $('play').setAttribute('aria-label', 'Play animation'); }
function setProgress(value, updateTable = true) {
  progress = Math.max(0, Math.min(1, value));
  $('scrubber').value = Math.round(progress * 1000);
  const frame = frames[Math.round(progress * (frames.length - 1))];
  if (frame) $('current-date').textContent = dayFormat.format(frame.time);
  $('scrubber').setAttribute('aria-valuetext', frame ? dayFormat.format(frame.time) : 'No listening data');
  paint();
  if (updateTable) renderTable();
}
function update() {
  stop();
  if (source === 'spotify') { renderSpotify(); return; }
  try {
    const { start, end } = parseHistoryRange($('start').value, $('end').value);
    activeRange = { start, end };
    $('range-error').hidden = true; $('start').removeAttribute('aria-invalid'); $('end').removeAttribute('aria-invalid');
    sourceRanges.set(source, { startDate: $('start').value, endDate: $('end').value, preset: $('history-range').value });
    const genres = source === 'demo' ? DEMO_GENRES : userGenres;
    frames = makeFrames(events, { dimension, metric, mode: $('mode').value, start, end, genres, includePrivate: $('private').checked });
    historyModel = historyLines(frames);
    const ids = new Set(historyModel.series.map(series => series.id));
    for (const id of hiddenHistory) if (!ids.has(id)) hiddenHistory.delete(id);
    historyFocus = null;
    $('history-legend').hidden = chartView !== 'line'; $('history-inspector').hidden = true;
    renderLegend('history-legend', historyModel, hiddenHistory, paint);
    const model = renderHistoryOverview(events, { start, end, includePrivate: $('private').checked, genres, demo: source === 'demo', metric: $('overview-sort').value, timeZone: $('activity-zone').value === 'UTC' ? 'UTC' : Intl.DateTimeFormat().resolvedOptions().timeZone });
    $('summary-stats').hidden = false; $('summary-stats').dataset.source = source;
    $('stat-label-one').textContent = 'Listening time'; $('stat-unit-one').textContent = 'minutes';
    $('stat-label-two').textContent = 'Artists'; $('stat-unit-two').textContent = integer.format(model.trackCount) + ' distinct tracks';
    $('stat-label-three').textContent = 'Selected dates';
    $('minutes').textContent = integer.format(model.minutes); $('artists').textContent = integer.format(model.artistCount);
    $('period').textContent = `${dayFormat.format(start)} – ${dayFormat.format(end)}`;
    $('event-count').textContent = `${integer.format(model.plays)} plays · ${integer.format(model.activeDays)} listening days`;
    const shortRange = end - start <= 93 * 86400000;
    $('first-date').textContent = (shortRange ? dayFormat : monthFormat).format(start);
    $('last-date').textContent = (shortRange ? dayFormat : monthFormat).format(end);
    $('chart-title').textContent = { artists: 'Top artists', tracks: 'Top tracks', genres: 'Genres' }[dimension];
    $('mode-help').textContent = $('mode').value === 'rolling' ? 'Each point shows the preceding 30 days within your selected range.' : 'Listening adds up from the start of your selected range.';
    let note = `${source === 'demo' ? 'Sample data' : 'Imported history'} · ${shortRange ? 'Daily' : 'Monthly'} snapshots · UTC`;
    if (metric === 'plays') note += ' · Plays longer than 30 seconds';
    if (dimension === 'genres') note += ` · ${model.minutes ? Math.round(model.classifiedMinutes / model.minutes * 100) : 0}% of minutes classified · Genres split equally`;
    if (chartView === 'line') note += ' · Five series with the highest peaks';
    $('chart-note').textContent = note;
    $('table-unit').textContent = metric === 'minutes' ? 'Minutes' : 'Plays';
    $('empty-chart').hidden = frames.some(frame => frame.items.length);
    syncWorkspace(); updateChartAvailability(); setProgress(1);
  } catch (error) { invalidateHistory(error); }
}
function updateConnection() { $('connect-top').textContent = isConnected() ? 'Spotify connected' : 'Connect Spotify'; }
function syncChartFormat() {
  const kind = source === 'spotify' ? 'spotify' : 'history';
  const choices = kind === 'spotify' ? [['list', 'Ranked list'], ['line', 'Line chart']] : [['line', 'Line chart'], ['bars', 'Bar race']];
  let preferred; try { preferred = localStorage.getItem('wg-view-' + kind); } catch {}
  chartView = choices.some(([value]) => value === preferred) ? preferred : choices[0][0];
  $('chart-view').replaceChildren(...choices.map(([value, text]) => new Option(text, value)));
  $('chart-view').value = chartView;
}
function updateTabs() {
  for (const item of document.querySelectorAll('[data-dimension]')) {
    const active = item.dataset.dimension === dimension;
    item.classList.toggle('active', active); item.setAttribute('aria-pressed', active);
    item.disabled = source === 'spotify' && item.dataset.dimension === 'genres';
    item.title = item.disabled ? 'Genres require imported listening history and a genre mapping.' : '';
  }
}
function useSource(next, { refresh = true, remember = true } = {}) {
  stop();
  source = next;
  syncChartFormat();
  $('data-source').value = source; $('music-search').value = '';
  if (remember) { try { localStorage.setItem('wg-source', source); } catch {} }
  $('notice').hidden = true; $('range-error').hidden = true;
  $('start').removeAttribute('aria-invalid'); $('end').removeAttribute('aria-invalid');
  const history = source !== 'spotify';
  $('spotify-panel').hidden = history; $('history-panel').hidden = !history; $('history-table').hidden = !history; $('genre-map').hidden = source !== 'import';
  if (!history && dimension === 'genres') dimension = 'artists';
  updateTabs(); updateConnection();
  $('data-help').textContent = source === 'spotify' ? 'Your favorites from Spotify. Save a snapshot each time you refresh.' : source === 'demo' ? 'A sample library to explore. Import history to see your own listening.' : 'Your listening history, kept on this device.';
  $('history-description').textContent = source === 'demo' ? 'Sample listening, not your Spotify account' : 'Changes across your selected listening history';
  if (!history) { activeRange = null; renderSpotify(); if (refresh && isConnected()) refreshSpotify(); return; }
  events = source === 'demo' ? (demoLibrary ??= demoEvents()) : savedEvents;
  const savedRange = sourceRanges.get(source);
  if (savedRange) {
    $('start').value = savedRange.startDate; $('end').value = savedRange.endDate; $('history-range').value = savedRange.preset;
  } else {
    const range = presetHistoryRange(events, 'all');
    $('start').value = range.startDate; $('end').value = range.endDate; $('history-range').value = 'all';
  }
  update();
}
function shorten(ctx, text, max) {
  if (ctx.measureText(text).width <= max) return text;
  while (text.length && ctx.measureText(text + '…').width > max) text = text.slice(0, -1);
  return text + '…';
}
function chartPalette() {
  const style = getComputedStyle(document.documentElement);
  return { background: style.getPropertyValue('--surface').trim(), text: style.getPropertyValue('--text').trim(), muted: style.getPropertyValue('--muted').trim(), grid: style.getPropertyValue('--chart-grid').trim(), label: style.getPropertyValue('--chart-label').trim() };
}
function lineColors() { return document.documentElement.dataset.theme === 'dark' ? darkLineColors : lightLineColors; }
function renderLegend(id, model, hidden, repaint) {
  $(id).replaceChildren(...model.series.map((series, index) => {
    const button = document.createElement('button'); button.className = 'legend-button'; button.setAttribute('aria-pressed', !hidden.has(series.id));
    const swatch = document.createElement('span'); swatch.className = 'legend-swatch'; swatch.style.backgroundColor = lineColors()[index % lineColors().length]; swatch.setAttribute('aria-hidden', 'true');
    button.append(swatch, document.createTextNode(series.name));
    button.onclick = () => { if (hidden.has(series.id)) hidden.delete(series.id); else hidden.add(series.id); button.setAttribute('aria-pressed', !hidden.has(series.id)); $('history-inspector').hidden = true; $('spotify-inspector').hidden = true; repaint(); if (id === 'history-legend') { updateChartAvailability(); renderTable(); } else renderSpotifyLineTable(); };
    return button;
  }));
}
function paintSpotify() {
  const target = $('spotify-chart'), width = target.clientWidth, height = target.clientHeight;
  if (!width || !height || chartView !== 'line' || source !== 'spotify') return;
  const ratio = Math.min(devicePixelRatio || 1, 2);
  if (target.width !== Math.round(width * ratio) || target.height !== Math.round(height * ratio)) { target.width = Math.round(width * ratio); target.height = Math.round(height * ratio); }
  const ctx = target.getContext('2d'); ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  const palette = chartPalette(); ctx.fillStyle = palette.background; ctx.fillRect(0, 0, width, height);
  drawLines(ctx, spotifyModel, { width, height, palette, colors: lineColors(), hidden: hiddenSpotify, focusIndex: spotifyFocus, title: 'Rank · 1 is highest' });
}
function bindInspector(canvasId, outputId, getModel, hidden, repaint, setFocus) {
  const target = $(canvasId), output = $(outputId);
  let selected = null;
  function inspect(index) {
    const model = getModel(); if (chartView !== 'line' || !model.times.length) return;
    selected = Math.max(0, Math.min(model.times.length - 1, index));
    setFocus(selected); repaint();
    const date = document.createElement('strong'); date.textContent = dayFormat.format(model.times[selected]);
    const values = model.series.flatMap((series, i) => {
      if (hidden.has(series.id)) return [];
      const value = series.values[selected], span = document.createElement('span');
      const mark = document.createElement('i'); mark.style.backgroundColor = lineColors()[i % lineColors().length]; mark.setAttribute('aria-hidden', 'true');
      const text = value === null ? 'Not in saved top list' : model.kind === 'rank' ? 'Rank ' + value : decimal.format(value) + (metric === 'minutes' ? ' min' : ' plays');
      span.append(mark, document.createTextNode(series.name + ': ' + text)); return [span];
    });
    output.replaceChildren(date, ...values); output.hidden = false;
  }
  target.onpointermove = event => {
    const model = getModel(); if (chartView !== 'line' || !model.times.length || playing) return;
    const bounds = target.getBoundingClientRect(), layout = lineGeometry(model, bounds.width, bounds.height);
    const fraction = Math.max(0, Math.min(1, (event.clientX - bounds.left - layout.left) / layout.plotWidth));
    output.setAttribute('aria-live', 'off');
    inspect(nearestTimeIndex(model.times, layout.first + (layout.last - layout.first) * fraction));
  };
  target.onkeydown = event => {
    if (chartView !== 'line' || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault(); output.setAttribute('aria-live', 'polite'); const model = getModel();
    const current = selected ?? model.times.length - 1;
    inspect(event.key === 'Home' ? 0 : event.key === 'End' ? model.times.length - 1 : current + (event.key === 'ArrowLeft' ? -1 : 1));
  };
  const reset = () => { selected = null; output.hidden = true; setFocus(null); repaint(); };
  target.onpointerleave = () => { if (document.activeElement !== target) reset(); }; target.onblur = reset;
}
function draw(target, position) {
  const ctx = target.getContext('2d');
  const width = target === canvas ? target.clientWidth : 1440;
  const height = target === canvas ? target.clientHeight : 820;
  if (!width || !height) return;
  const ratio = target === canvas ? Math.min(devicePixelRatio || 1, 2) : 1;
  if (target.width !== Math.round(width * ratio) || target.height !== Math.round(height * ratio)) { target.width = Math.round(width * ratio); target.height = Math.round(height * ratio); }
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  const palette = chartPalette();
  ctx.fillStyle = palette.background; ctx.fillRect(0, 0, width, height);
  if (!frames.length) return;
  if (chartView === 'line') {
    drawLines(ctx, historyModel, { width, height, palette, colors: lineColors(), hidden: hiddenHistory, focusIndex: target === canvas ? historyFocus : null, position, scale: target === canvas ? 1 : 1.55, includeLegend: target !== canvas, title: (source === 'demo' ? 'Demo · ' : '') + (metric === 'minutes' ? 'Minutes' : 'Plays') });
    return;
  }
  const mobile = width < 500;
  const count = mobile ? 8 : 10;
  const scale = target === canvas ? 1 : 1.55;
  const labelWidth = mobile ? width * .32 : Math.max(160 * scale, Math.min(255 * scale, width * .29));
  const left = labelWidth + (mobile ? 6 : 16 * scale), right = mobile ? 36 : 60 * scale;
  const top = mobile ? 58 : 70 * scale, bottom = 24 * scale;
  const available = width - left - right;
  const row = (height - top - bottom) / count;
  const index = position * (frames.length - 1);
  const before = frames[Math.floor(index)], after = frames[Math.min(Math.floor(index) + 1, frames.length - 1)];
  const fraction = index - Math.floor(index), ease = fraction * fraction * (3 - 2 * fraction);
  const a = new Map(before.items.map((item, rank) => [item.id, { ...item, rank }]));
  const b = new Map(after.items.map((item, rank) => [item.id, { ...item, rank }]));
  const ids = new Set([...before.items.slice(0, count).map(x => x.id), ...after.items.slice(0, count).map(x => x.id)]);
  const max = Math.max(1, (before.items[0]?.value || 0) * (1 - ease) + (after.items[0]?.value || 0) * ease);
  ctx.textBaseline = 'middle';
  ctx.fillStyle = palette.muted; ctx.font = `${mobile ? 11 : 13 * scale}px system-ui`; ctx.textAlign = 'left';
  ctx.fillText(source === 'demo' ? 'Demo history' : 'Listening history', 12 * scale, 22 * scale);
  ctx.fillStyle = palette.text; ctx.font = `500 ${mobile ? 18 : 23 * scale}px system-ui`; ctx.textAlign = 'right';
  ctx.fillText(monthFormat.format(before.time + (after.time - before.time) * fraction), width - 12 * scale, 24 * scale);
  ctx.strokeStyle = palette.grid; ctx.lineWidth = 1;
  for (let tick = 0; tick <= 4; tick++) {
    const x = left + available * tick / 4;
    ctx.beginPath(); ctx.moveTo(x, top - 7); ctx.lineTo(x, height - bottom + 2); ctx.stroke();
    if (tick) { ctx.font = `${mobile ? 10 : 12 * scale}px system-ui`; ctx.fillStyle = palette.muted; ctx.textAlign = 'center'; ctx.fillText(formatValue(max * tick / 4), x, height - 9 * scale); }
  }
  ctx.save(); ctx.beginPath(); ctx.rect(0, top - 2, width, height - top - bottom + 3); ctx.clip();
  for (const id of ids) {
    const first = a.get(id), second = b.get(id);
    const rankA = Math.min(first?.rank ?? count, count), rankB = Math.min(second?.rank ?? count, count);
    const rank = rankA * (1 - ease) + rankB * ease;
    const value = (first?.value || 0) * (1 - ease) + (second?.value || 0) * ease;
    if (value < .001) continue;
    const y = top + rank * row, barHeight = row * .69;
    ctx.fillStyle = color(id); ctx.beginPath(); ctx.roundRect(left, y + row * .1, Math.max(1, available * value / max), barHeight, 3 * scale); ctx.fill();
    ctx.textAlign = 'right'; ctx.fillStyle = palette.text; ctx.font = `500 ${mobile ? 12 : 14 * scale}px system-ui`;
    ctx.fillText(shorten(ctx, (first || second).name, labelWidth - 19 * scale), left - 10 * scale, y + row * .45);
    ctx.textAlign = 'left'; ctx.fillStyle = palette.label; ctx.font = `${mobile ? 11 : 12 * scale}px system-ui`;
    ctx.fillText(formatValue(value), left + available * value / max + 6 * scale, y + row * .45);
  }
  ctx.restore();
}
function paint() { draw(canvas, progress); }
function renderTable() {
  const line = chartView === 'line';
  $('table-first').textContent = line ? 'Observation (UTC)' : 'Rank';
  $('history-table-label').textContent = line ? 'View visible line-chart data' : 'View this frame’s ranking';
  const items = line ? lineDataRows(historyModel, hiddenHistory).map(item => [new Date(item.time).toISOString(), item.name, item.value === null ? 'Not observed' : formatValue(item.value)]) : (frames[Math.round(progress * (frames.length - 1))]?.items.slice(0, 20) || []).map((item, index) => [String(index + 1), item.name, formatValue(item.value)]);
  $('ranking-body').replaceChildren(...items.map(values => {
    const row = document.createElement('tr');
    for (const text of values) { const cell = document.createElement('td'); cell.textContent = text; row.append(cell); }
    return row;
  }));
}
function renderSpotifyLineTable() {
  $('spotify-line-body').replaceChildren(...lineDataRows(spotifyModel, hiddenSpotify).map(item => {
    const row = document.createElement('tr');
    for (const text of [utcDate(item.time), item.name, item.value ?? 'Not in saved top list']) { const cell = document.createElement('td'); cell.textContent = text; row.append(cell); }
    return row;
  }));
}
function tick(now) {
  if (!playing) return;
  const elapsed = Math.min(now - lastTick, 100);
  lastTick = now;
  setProgress(progress + elapsed / (Number($('duration').value) * 1000), false);
  if (progress >= 1) { stop(); renderTable(); return; }
  animation = requestAnimationFrame(tick);
}
function download(blob, name) { const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
async function exportVideo() {
  if (exporting || importJob || genreBusy || $('export').disabled) return;
  if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) { notify('Video export is unavailable in this browser. Download CSV instead.', true); return; }
  const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(type => MediaRecorder.isTypeSupported(type));
  if (!mime) { notify('This browser cannot record WebM video. Download CSV instead.', true); return; }
  stop(); exporting = true;
  const previousProgress = progress;
  const disabled = [...document.querySelectorAll('button,input,select')].filter(element => element.id !== 'cancel-export').map(element => [element, element.disabled]);
  disabled.forEach(([element]) => { element.disabled = true; });
  $('cancel-export').hidden = false;
  const offscreen = document.createElement('canvas'); offscreen.width = 1440; offscreen.height = 820;
  let stream, recorder, timer, cancelled = false;
  const chunks = [];
  try {
    draw(offscreen, 0); stream = offscreen.captureStream(30);
    recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6000000 });
    await new Promise((resolve, reject) => {
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      recorder.onstop = resolve;
      recorder.onerror = () => reject(new Error('Video recording failed. Try again or download CSV.'));
      recordingCancel = () => { cancelled = true; clearInterval(timer); if (recorder.state !== 'inactive') recorder.stop(); else resolve(); };
      recorder.start(250);
      notify('Recording your chart. Keep this tab visible; you can cancel at any time.');
      const duration = Number($('duration').value) * 1000, start = performance.now();
      timer = setInterval(() => {
        try {
          const fraction = Math.min(1, (performance.now() - start) / duration);
          draw(offscreen, fraction); setProgress(fraction, false);
          $('export').textContent = `Recording ${Math.round(fraction * 100)}%`;
          if (fraction >= 1) { clearInterval(timer); recorder.stop(); }
        } catch (error) { reject(error); }
      }, 1000 / 30);
    });
    if (cancelled) notify('Recording cancelled. No video was saved.');
    else { download(new Blob(chunks, { type: 'video/webm' }), `spotify-dive-${dimension}-${chartView}.webm`); notify('Your video is ready. It was created on this device.'); }
  } catch (error) { notify(error.message, true); }
  finally {
    clearInterval(timer); if (recorder?.state === 'recording') recorder.stop(); stream?.getTracks().forEach(track => track.stop());
    recordingCancel = null; exporting = false; disabled.forEach(([element, wasDisabled]) => { element.disabled = wasDisabled; });
    $('cancel-export').hidden = true; $('export').textContent = 'Export video'; setProgress(previousProgress); updateChartAvailability();
  }
}
function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('wrapped-graphed', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('data');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('Local storage is unavailable. Files will work for this session only.'));
  });
}
function dbRead(key) { return new Promise((resolve, reject) => { const req = db.transaction('data').objectStore('data').get(key); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); }); }
function dbWrite(key, value) { return new Promise((resolve, reject) => { const tx = db.transaction('data', 'readwrite'); tx.objectStore('data').put(value, key); tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); }); }
function cancelImport() {
  if (!importJob) return;
  importJob.worker?.terminate();
  importJob.reject?.(new DOMException('Import cancelled.', 'AbortError'));
}
async function importFiles(files) {
  if (!files.length || importJob) return;
  const chosen = [...files], version = dataVersion;
  if (chosen.some(file => !file.name.toLowerCase().endsWith('.json'))) { notify('Choose extracted .json files. ZIP archives are not supported.', true); return; }
  const job = { worker: null, reject: null }; importJob = job; updateChartAvailability();
  open('import-dialog'); $('browse').disabled = true; $('browse').textContent = 'Reading history…'; $('import-report').hidden = false; $('import-report').textContent = 'Processing your files locally…';
  try {
    job.worker = new Worker(new URL('./import-worker.js', import.meta.url), { type: 'module' });
    const result = await new Promise((resolve, reject) => {
      job.reject = reject;
      job.worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve(data);
      job.worker.onerror = () => reject(new Error('The import could not finish. Try a smaller listening-history JSON file.'));
      job.worker.postMessage({ files: chosen, existing: savedEvents });
    });
    if (version !== dataVersion) return;
    if (!result.reports.some(report => report.accepted)) throw new Error('No music listening events found. Choose Spotify streaming-history JSON files.');
    const nextEvents = result.events;
    let persisted = true;
    try { if (db) await dbWrite('events', nextEvents); else persisted = false; } catch { persisted = false; }
    if (version !== dataVersion) return;
    savedEvents = nextEvents;
    sourceRanges.delete('import'); useSource('import'); setPage('overview');
    const summary = result.reports.reduce((sum, report) => ({ accepted: sum.accepted + report.accepted, duplicates: sum.duplicates + report.duplicates, excluded: sum.excluded + report.nonMusic + report.invalid }), { accepted: 0, duplicates: 0, excluded: 0 });
    const report = `${integer.format(summary.accepted - summary.duplicates)} new listening events · ${integer.format(summary.duplicates)} overlaps skipped · ${integer.format(summary.excluded)} non-music or invalid records excluded. ${persisted ? 'Saved in this browser.' : 'Browser storage unavailable; available for this session only.'}`;
    $('import-report').textContent = report;
    const view = document.createElement('button'); view.className = 'button primary wide'; view.textContent = 'Explore my listening'; view.onclick = () => close('import-dialog'); $('import-report').append(view);
    notify(report);
  } catch (error) { if (version === dataVersion && error.name !== 'AbortError') { $('import-report').textContent = error.message; notify(error.message, true); } }
  finally { job.worker?.terminate(); if (importJob === job) { importJob = null; $('browse').disabled = false; $('browse').textContent = 'Choose files'; $('files').value = ''; updateChartAvailability(); } }
}
function renderSpotify() {
  const { current, previous } = snapshotPair(snapshots, $('time-range').value);
  renderSpotifyOverview(current, windowLabels[$('time-range').value]);
  syncWorkspace(current);
  updateConnection();
  $('spotify-title').textContent = dimension === 'tracks' ? 'Top tracks' : 'Top artists';
  $('refresh').disabled = spotifyLoading || !isConnected();
  $('time-range').disabled = spotifyLoading;
  $('summary-stats').hidden = !current || currentPage !== 'trends';
  $('summary-stats').dataset.source = 'spotify';
  if (current) {
    $('stat-label-one').textContent = 'Top artist';
    $('minutes').textContent = current.artists[0]?.name || 'No artists yet';
    $('stat-unit-one').textContent = current.artists.length + ' ranked artists';
    $('stat-label-two').textContent = 'Top track';
    $('artists').textContent = current.tracks[0]?.name || 'No tracks yet';
    $('stat-unit-two').textContent = current.tracks[0]?.artist || 'No artist available';
    $('stat-label-three').textContent = 'Updated';
    $('period').textContent = dayFormat.format(Date.parse(current.date));
    $('event-count').textContent = windowLabels[current.timeRange];
  }
  const rows = rankingRows(current, previous, dimension);
  spotifyModel = rankingLines(snapshots, $('time-range').value, dimension);
  const ids = new Set(spotifyModel.series.map(series => series.id));
  for (const id of hiddenSpotify) if (!ids.has(id)) hiddenSpotify.delete(id);
  spotifyFocus = null;
  $('spotify-ranking').hidden = chartView === 'line';
  $('spotify-line-view').hidden = chartView !== 'line' || !rows.length;
  $('spotify-inspector').hidden = true;
  $('spotify-line-note').textContent = spotifyModel.times.length < 2 ? 'One saved day. More daily snapshots will show how your rankings change.' : 'Latest top five across ' + spotifyModel.times.length + ' saved days. Gaps mean an item was outside the saved top list.';
  renderLegend('spotify-legend', spotifyModel, hiddenSpotify, paintSpotify);
  renderSpotifyLineTable();
  $('spotify-ranking').replaceChildren(...rows.map(item => {
    const li = document.createElement('li'); li.className = 'ranking-row';
    const rank = document.createElement('span'); rank.className = 'rank-number'; rank.textContent = String(item.rank).padStart(2, '0');
    const nameGroup = document.createElement('div');
    const validUrl = typeof item.url === 'string' && item.url.startsWith('https://open.spotify.com/');
    const name = document.createElement(validUrl ? 'a' : 'span'); name.className = 'rank-name'; name.textContent = item.name;
    if (validUrl) { name.href = item.url; name.target = '_blank'; name.rel = 'noopener noreferrer'; }
    nameGroup.append(name);
    if (item.artist) { const detail = document.createElement('span'); detail.className = 'rank-detail'; detail.textContent = item.artist; nameGroup.append(detail); }
    const movement = document.createElement('span'); movement.className = 'rank-change';
    if (item.change === 'new') { movement.textContent = 'New to list'; }
    else if (item.change > 0) { movement.textContent = 'Up ' + item.change; movement.classList.add('up'); }
    else if (item.change < 0) { movement.textContent = 'Down ' + Math.abs(item.change); }
    else if (item.change === 0) { movement.textContent = 'No change'; }
    li.append(rank, nameGroup, movement); return li;
  }));
  $('spotify-empty').hidden = rows.length > 0;
  $('spotify-empty').querySelector('h3').textContent = spotifyLoading ? 'Loading rankings' : current ? 'No rankings for this window' : 'No rankings yet';
  $('spotify-empty').querySelector('p').textContent = isConnected() ? 'Your Spotify account is connected. Choose another window or refresh your rankings.' : 'Connect your account to see your top artists and tracks.';
  $('connect-empty').hidden = isConnected();
  $('spotify-status').textContent = spotifyLoading ? 'Updating from Spotify…' : current ? (isConnected() ? 'Updated ' : 'Saved ') + dayFormat.format(Date.parse(current.date)) + ' · ' + windowLabels[current.timeRange] : isConnected() ? 'Choose a window to load your rankings.' : 'Connect Spotify to load your rankings.';
  const count = snapshots.filter(s => s.timeRange === $('time-range').value).length;
  $('snapshot-info').textContent = current ? (previous ? 'Changes since ' + dayFormat.format(Date.parse(previous.date)) + '. ' : '') + count + ' daily snapshot' + (count === 1 ? '' : 's') + ' available. Spotify supplies ranks; import JSON for listening totals and historical animations.' : 'Spotify supplies rankings. Import JSON for listening totals and historical animations.';
  paintSpotify();
}
function openConnect() { $('auth-error').hidden = true; $('copy-redirect').textContent = 'Copy redirect URI'; $('connected-actions').hidden = !isConnected(); $('setup-details').open = !isConnected(); $('redirect').textContent = redirectUri(); open('connect-dialog'); }
async function refreshSpotify() {
  if (spotifyLoading || !isConnected()) return;
  const version = spotifyVersion;
  spotifyLoading = true; if (source === 'spotify') renderSpotify();
  const timeRange = $('time-range').value;
  let failure = '';
  try {
    const snapshot = await captureRankings(timeRange);
    if (version !== spotifyVersion || !isConnected()) return;
    snapshots = [...snapshots.filter(item => !(item.date.slice(0, 10) === snapshot.date.slice(0, 10) && item.timeRange === timeRange)), snapshot].slice(-365);
    if (!snapshot.savedLocally) notify('Rankings loaded for this session. Browser storage is unavailable, so this snapshot could not be saved.');
  } catch (error) { if (!isSpotifyCancellation(error) && version === spotifyVersion) failure = error.message; }
  finally {
    if (version === spotifyVersion) {
      spotifyLoading = false;
      if (source === 'spotify') { renderSpotify(); if (failure) { $('spotify-status').textContent = failure; notify(failure, true); } }
    }
  }
}
function openSpotify() { close('connect-dialog'); useSource('spotify'); }
for (const id of ['connect-top', 'connect-empty', 'welcome-connect']) $(id).onclick = openConnect;
for (const id of ['import-top', 'welcome-import', 'activity-import']) $(id).onclick = () => open('import-dialog');
$('try-demo').onclick = () => { useSource('demo'); setPage('overview'); };
for (const button of document.querySelectorAll('[data-page]')) button.onclick = () => { stop(); setPage(button.dataset.page); };
$('music-search').oninput = refreshFavoriteLists;
$('overview-sort').onchange = update; $('activity-zone').onchange = update;
$('history-range').onchange = () => { if ($('history-range').value !== 'custom') setRangePreset($('history-range').value); };
$('cancel-export').onclick = () => recordingCancel?.();
$('overview-import').onclick = () => open('import-dialog');
$('overview-genres').onclick = () => $('genre-map').click();
for (const id of ['import-instead', 'spotify-import']) $(id).onclick = () => { close('connect-dialog'); open('import-dialog'); };
$('data-source').onchange = event => {
  if (event.target.value === 'import' && !savedEvents.length) { $('data-source').value = source; open('import-dialog'); return; }
  useSource(event.target.value);
};
$('chart-view').onchange = event => {
  chartView = event.target.value; stop();
  try { localStorage.setItem('wg-view-' + (source === 'spotify' ? 'spotify' : 'history'), chartView); } catch {}
  update();
};
for (const button of document.querySelectorAll('[data-dimension]')) button.onclick = () => {
  dimension = button.dataset.dimension; hiddenHistory.clear(); hiddenSpotify.clear(); updateTabs(); update();
};
for (const next of ['minutes', 'plays']) $('metric-' + next).onclick = () => {
  metric = next;
  for (const value of ['minutes', 'plays']) { $('metric-' + value).classList.toggle('selected', value === metric); $('metric-' + value).setAttribute('aria-pressed', value === metric); }
  update();
};
for (const id of ['start', 'end']) $(id).onchange = () => { $('history-range').value = 'custom'; update(); };
for (const id of ['mode', 'private']) $(id).onchange = update;
$('scrubber').oninput = event => { stop(); setProgress(Number(event.target.value) / 1000); };
$('play').onclick = () => { if (playing) { stop(); renderTable(); return; } if (progress >= 1) setProgress(0); playing = true; lastTick = performance.now(); $('play').textContent = 'Ⅱ'; $('play').setAttribute('aria-label', 'Pause animation'); animation = requestAnimationFrame(tick); };
document.addEventListener('visibilitychange', () => { if (document.hidden) { if (playing) { stop(); renderTable(); } recordingCancel?.(); } });
new ResizeObserver(paint).observe(canvas);
new ResizeObserver(paintSpotify).observe($('spotify-chart'));
bindInspector('chart', 'history-inspector', () => historyModel, hiddenHistory, paint, index => { historyFocus = index; });
bindInspector('spotify-chart', 'spotify-inspector', () => spotifyModel, hiddenSpotify, paintSpotify, index => { spotifyFocus = index; });
$('theme').value = document.documentElement.dataset.theme;
$('theme').onchange = event => { document.documentElement.dataset.theme = event.target.value; try { localStorage.setItem('wg-theme', event.target.value); } catch {} renderLegend('history-legend', historyModel, hiddenHistory, paint); renderLegend('spotify-legend', spotifyModel, hiddenSpotify, paintSpotify); paint(); paintSpotify(); };
$('export').onclick = exportVideo;
$('download-csv').onclick = () => {
  if ($('download-csv').disabled) return;
  const quote = value => '"' + String(/^[=+@\-\t\r]/.test(String(value)) ? "'" + value : value).replace(/"/g, '""') + '"';
  const lines = [(chartView === 'line' ? ['timestamp_utc', 'name', metric] : ['timestamp_utc', 'rank', 'name', metric]).map(quote).join(',')];
  if (chartView === 'line') for (const item of lineDataRows(historyModel, hiddenHistory)) lines.push([new Date(item.time).toISOString(), item.name, item.value === null ? '' : item.value.toFixed(metric === 'plays' && dimension !== 'genres' ? 0 : 3)].map(quote).join(','));
  else for (const frame of frames) frame.items.slice(0, 20).forEach((item, i) => lines.push([new Date(frame.time).toISOString(), i + 1, item.name, item.value.toFixed(metric === 'plays' && dimension !== 'genres' ? 0 : 3)].map(quote).join(',')));
  download(new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }), 'spotify-dive-' + dimension + '-' + chartView + '.csv');
};
$('browse').onclick = () => $('files').click();
$('files').onchange = event => importFiles(event.target.files);
$('drop-zone').ondragover = event => { event.preventDefault(); $('drop-zone').classList.add('dragover'); };
$('drop-zone').ondragleave = () => $('drop-zone').classList.remove('dragover');
$('drop-zone').ondrop = event => { event.preventDefault(); $('drop-zone').classList.remove('dragover'); if (!$('browse').disabled) importFiles(event.dataTransfer.files); };

$('genre-map').onclick = () => {
  const artists = [...new Set(savedEvents.map(event => event.artist))].sort((a, b) => a.localeCompare(b));
  $('genre-artist').replaceChildren(...artists.map(artist => new Option(artist, artist)));
  $('genre-tags').value = artists.length ? (Array.isArray(userGenres[artists[0]]) ? userGenres[artists[0]] : []).join(', ') : '';
  $('genre-save-status').textContent = artists.length ? '' : 'Import listening history to add artist genres.';
  $('genre-info').textContent = Object.values(userGenres).filter(tags => Array.isArray(tags) && tags.length).length + ' artists have saved genre labels.';
  open('genre-dialog');
};
$('genre-artist').onchange = () => { $('genre-tags').value = (Array.isArray(userGenres[$('genre-artist').value]) ? userGenres[$('genre-artist').value] : []).join(', '); $('genre-save-status').textContent = ''; };

function setGenreBusy(value) {
  genreBusy = value; updateChartAvailability();
  for (const control of document.querySelectorAll('#genre-editor button,#genre-editor input,#genre-editor select,#choose-genres')) control.disabled = value;
}
$('genre-editor').onsubmit = async event => {
  event.preventDefault();
  const artist = $('genre-artist').value; if (!artist || genreBusy) return;
  const version = dataVersion;
  setGenreBusy(true);
  try {
    const next = validateGenreMap({ ...userGenres, [artist]: $('genre-tags').value.split(',').map(tag => tag.trim()).filter(Boolean) });
    let persisted = false;
    try { if (db) { await dbWrite('genres', next); persisted = true; } } catch {}
    if (version !== dataVersion) return;
    userGenres = next; update();
    $('genre-save-status').textContent = `${artist} updated. ${persisted ? 'Saved in this browser.' : 'Available for this session only.'}`;
  } catch (error) { $('genre-save-status').textContent = error.message; }
  finally { setGenreBusy(false); }
};
$('manage-data').onclick = () => {
  const values = [['Listening events', integer.format(savedEvents.length)], ['Artists with genre labels', integer.format(Object.values(userGenres).filter(tags => tags.length).length)], ['Saved Spotify snapshots', integer.format(snapshots.length)]];
  $('local-data-summary').replaceChildren(...values.map(([name, value]) => { const row = document.createElement('div'), label = document.createElement('dt'), count = document.createElement('dd'); label.textContent = name; count.textContent = value; row.append(label, count); return row; }));
  open('data-dialog');
};
$('manage-import').onclick = () => { close('data-dialog'); open('import-dialog'); };

$('choose-genres').onclick = () => $('genre-file').click();
$('genre-file').onchange = async event => {
  if (genreBusy) { $('genre-file').value = ''; return; }
  setGenreBusy(true);
  try {
    const file = event.target.files[0]; if (!file) return;
    const version = dataVersion;
    if (file.size > 5 * 1024 * 1024) throw new Error('Genre mapping files must be under 5 MB.');
    const nextGenres = validateGenreMap(JSON.parse(await file.text()));
    if (version !== dataVersion) return;
    let persisted = false; try { if (db) { await dbWrite('genres', nextGenres); persisted = true; } } catch {}
    if (version !== dataVersion) return;
    userGenres = nextGenres; close('genre-dialog'); update(); notify(Object.keys(userGenres).length + ' artist genre mappings loaded.' + (persisted ? '' : ' Session only: local storage unavailable.'));
  } catch (error) { notify('Genre mapping: ' + error.message, true); }
  finally { $('genre-file').value = ''; setGenreBusy(false); }
};
try { $('client-id').value = localStorage.getItem('wg-client-id') || ''; } catch {}
$('authorize').onclick = async () => {
  $('auth-error').hidden = true;
  try { const clientId = $('client-id').value.trim(); await authorize(clientId); localStorage.setItem('wg-client-id', clientId); }
  catch (error) { if (!isSpotifyCancellation(error)) { $('auth-error').textContent = error.message; $('auth-error').hidden = false; } }
};
$('copy-redirect').onclick = async () => { try { await navigator.clipboard.writeText(redirectUri()); $('copy-redirect').textContent = 'Copied'; } catch { $('copy-redirect').textContent = 'Select and copy the URI above'; } };
$('favorites').onclick = openSpotify;
$('refresh').onclick = refreshSpotify;
$('time-range').onchange = () => { try { localStorage.setItem('wg-window', $('time-range').value); } catch {} renderSpotify(); if (isConnected()) refreshSpotify(); };
$('disconnect').onclick = () => {
  spotifyVersion++; disconnect(); spotifyLoading = false; snapshots = []; close('connect-dialog'); updateConnection();
  if (source === 'spotify') renderSpotify();
  notify('Spotify disconnected. Saved ranking snapshots and session tokens were deleted.');
};
$('clear-footer').onclick = () => { close('data-dialog'); open('clear-dialog'); };
$('confirm-clear').onclick = async () => {
  dataVersion++; spotifyVersion++; cancelImport(); disconnect(); spotifyLoading = false;
  try {
    if (db) await new Promise((resolve, reject) => { const tx = db.transaction('data', 'readwrite'); tx.objectStore('data').clear(); tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); });
    disconnect(); localStorage.removeItem('wg-client-id'); localStorage.removeItem('wg-source'); localStorage.removeItem('wg-window'); $('client-id').value = ''; $('time-range').value = 'short_term'; savedEvents = []; userGenres = {}; snapshots = []; sourceRanges.clear();
    $('import-report').replaceChildren(); $('import-report').hidden = true;
    close('clear-dialog'); useSource('spotify', { refresh: false, remember: false }); notify('Saved listening data and Spotify connection cleared.');
  } catch { close('clear-dialog'); notify('Could not clear browser storage. Use your browser’s site-data settings to remove it.', true); }
};
try { db = await openDatabase(); savedEvents = await dbRead('events') || []; userGenres = await dbRead('genres') || {}; }
catch (error) { notify(error.message, true); }
try {
  const justConnected = await finishAuthorization();
  let preferred; try { preferred = localStorage.getItem('wg-source'); } catch {}
  useSource(justConnected ? 'spotify' : chooseSource({ connected: isConnected(), hasSnapshot: snapshots.length > 0, hasHistory: savedEvents.length > 0, preferred }), { remember: justConnected });
}
catch (error) { if (!isSpotifyCancellation(error)) { notify(error.message, true); openConnect(); $('auth-error').textContent = error.message; $('auth-error').hidden = false; } }
