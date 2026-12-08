import { makeFrames, demoEvents, DEMO_GENRES, validateGenreMap } from './core.js';
import { authorize, finishAuthorization, redirectUri, isConnected, disconnect, captureRankings, readSnapshots } from './spotify.js';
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
let db;
function notify(message, error = false) { $('notice').textContent = message; $('notice').className = 'notice' + (error ? ' error' : ''); $('notice').hidden = false; }
function open(id) { if (!$(id).open) $(id).showModal(); }
function close(id) { $(id).close(); }
function color(id) { let hash = 0; for (const c of id) hash = ((hash << 5) - hash + c.charCodeAt(0)) | 0; return colors[Math.abs(hash) % colors.length]; }
const utcDate = time => new Date(time).toISOString().slice(0, 10);
function selectedEvents() {
  const from = Date.parse($('start').value + 'T00:00:00Z'), until = Date.parse($('end').value + 'T23:59:59.999Z');
  return events.filter(e => e.time >= from && e.time <= until && ($('private').checked || !e.private));
}
function stop() { playing = false; cancelAnimationFrame(animation); $('play').textContent = '▶'; $('play').setAttribute('aria-label', 'Play animation'); }
function setProgress(value, updateTable = true) {
  progress = Math.max(0, Math.min(1, value));
  $('scrubber').value = Math.round(progress * 1000);
  const frame = frames[Math.round(progress * (frames.length - 1))];
  if (frame) $('current-date').textContent = monthFormat.format(frame.time).toUpperCase();
  paint();
  if (updateTable) renderTable();
}
function update() {
  stop();
  if (source === 'spotify') { renderSpotify(); return; }
  try {
    if (!$('start').value || !$('end').value) return;
    const start = Date.parse($('start').value + 'T00:00:00Z');
    const end = Date.parse($('end').value + 'T23:59:59.999Z');
    frames = makeFrames(events, { dimension, metric, mode: $('mode').value, start, end, genres: source === 'demo' ? DEMO_GENRES : userGenres, includePrivate: $('private').checked });
    historyModel = historyLines(frames); hiddenHistory.clear(); historyFocus = null;
    $('history-legend').hidden = chartView !== 'line'; $('history-inspector').hidden = true;
    renderLegend('history-legend', historyModel, hiddenHistory, paint);
    const selected = selectedEvents();
    $('summary-stats').hidden = false;
    $('summary-stats').dataset.source = source;
    $('stat-label-one').textContent = 'Listening time'; $('stat-unit-one').textContent = 'minutes';
    $('stat-label-two').textContent = 'Artists'; $('stat-unit-two').textContent = 'distinct artists';
    $('stat-label-three').textContent = 'Date range';
    $('minutes').textContent = integer.format(selected.reduce((sum, e) => sum + e.ms / 60000, 0));
    $('artists').textContent = integer.format(new Set(selected.map(e => e.artist)).size);
    $('period').textContent = `${monthFormat.format(start)} – ${monthFormat.format(end)}`;
    $('event-count').textContent = `${integer.format(selected.length)} listening events`;
    $('first-date').textContent = monthFormat.format(start).toUpperCase();
    $('last-date').textContent = monthFormat.format(end).toUpperCase();
    $('chart-title').textContent = { artists: 'Top artists', tracks: 'Top tracks', genres: 'Genres' }[dimension];
    let note = `${source === 'demo' ? 'Synthetic sample data' : 'Imported history'} · Monthly frames · UTC`;
    if (metric === 'plays') note += ' · Plays > 30 sec';
    if (dimension === 'genres') {
      const mapping = source === 'demo' ? DEMO_GENRES : userGenres;
      const total = selected.reduce((n, e) => n + e.ms, 0);
      const known = selected.reduce((n, e) => n + (Array.isArray(mapping[e.artist]) && mapping[e.artist].length ? e.ms : 0), 0);
      note = `${source === 'demo' ? 'Demo genre mapping' : 'Your genre mapping'} · ${total ? Math.round(known / total * 100) : 0}% of minutes classified · Split equally · UTC`;
    }
    if (chartView === 'line') note += ' · Five series with the highest peaks';
    $('chart-note').textContent = note;
    $('table-unit').textContent = metric === 'minutes' ? 'Minutes' : 'Plays';
    $('empty-chart').hidden = frames.some(f => f.items.length);
    $('play').disabled = !frames.some(f => f.items.length) || frames.length < 2;
    $('export').disabled = $('play').disabled;
    setProgress(1);
  } catch (error) { notify(error.message, true); }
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
  $('data-source').value = source;
  if (remember) { try { localStorage.setItem('wg-source', source); } catch {} }
  $('notice').hidden = true;
  const history = source !== 'spotify';
  $('spotify-panel').hidden = history; $('history-panel').hidden = !history; $('history-table').hidden = !history; $('genre-map').hidden = !history;
  if (!history && dimension === 'genres') dimension = 'artists';
  updateTabs(); updateConnection();
  $('data-help').textContent = source === 'spotify' ? 'Your top artists and tracks from Spotify.' : source === 'demo' ? 'Sample listening history. Choose Spotify or import JSON for your own data.' : 'Listening totals and changes over time from your imported files.';
  $('history-description').textContent = source === 'demo' ? 'Sample data · Not your Spotify listening' : 'Your imported listening history';
  if (!history) { renderSpotify(); if (refresh && isConnected()) refreshSpotify(); return; }
  events = source === 'demo' ? demoEvents() : savedEvents;
  if (events.length) { $('start').value = utcDate(events[0].time); $('end').value = utcDate(events.at(-1).time); }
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
    button.onclick = () => { if (hidden.has(series.id)) hidden.delete(series.id); else hidden.add(series.id); button.setAttribute('aria-pressed', !hidden.has(series.id)); $('history-inspector').hidden = true; $('spotify-inspector').hidden = true; repaint(); };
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
    inspect(nearestTimeIndex(model.times, layout.first + (layout.last - layout.first) * fraction));
  };
  target.onkeydown = event => {
    if (chartView !== 'line' || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault(); const model = getModel();
    const current = selected ?? model.times.length - 1;
    inspect(event.key === 'Home' ? 0 : event.key === 'End' ? model.times.length - 1 : current + (event.key === 'ArrowLeft' ? -1 : 1));
  };
  const reset = () => { selected = null; output.hidden = true; setFocus(null); repaint(); };
  target.onpointerleave = reset; target.onblur = reset;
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
  const items = frames[Math.round(progress * (frames.length - 1))]?.items.slice(0, 20) || [];
  $('ranking-body').replaceChildren(...items.map((item, i) => {
    const row = document.createElement('tr');
    for (const text of [String(i + 1), item.name, formatValue(item.value)]) { const cell = document.createElement('td'); cell.textContent = text; row.append(cell); }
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
  if (exporting) return;
  if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) { notify('Video export is not supported in this browser. Try Chrome or Edge, or download CSV.', true); return; }
  const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(type => MediaRecorder.isTypeSupported(type));
  if (!mime) { notify('This browser cannot export WebM video. Try Chrome or Edge.', true); return; }
  stop(); exporting = true;
  const disabled = [...document.querySelectorAll('button,input,select')].map(element => [element, element.disabled]);
  disabled.forEach(([element]) => { element.disabled = true; });
  const offscreen = document.createElement('canvas'); offscreen.width = 1440; offscreen.height = 820;
  draw(offscreen, 0);
  let stream, recorder, timer;
  const chunks = [];
  try {
    stream = offscreen.captureStream(30);
    recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6000000 });
    const finished = new Promise((resolve, reject) => {
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      recorder.onstop = resolve;
      recorder.onerror = () => reject(new Error('Video recording failed. Please try again.'));
    });
    recorder.start(250);
    notify('Recording your chart. Keep this tab visible until the download begins.');
    const duration = Number($('duration').value) * 1000, start = performance.now();
    await new Promise(resolve => {
      timer = setInterval(() => {
        const fraction = Math.min(1, (performance.now() - start) / duration);
        draw(offscreen, fraction); setProgress(fraction, false);
        $('export').textContent = `Exporting ${Math.round(fraction * 100)}%`;
        if (fraction >= 1) { clearInterval(timer); resolve(); }
      }, 1000 / 30);
    });
    recorder.stop(); await finished;
    download(new Blob(chunks, { type: 'video/webm' }), `wrapped-graphed-${dimension}-${chartView}.webm`);
    notify('Your WebM video is ready. The chart data and video were created on this device.');
  } catch (error) { notify(error.message, true); }
  finally { clearInterval(timer); if (recorder?.state === 'recording') recorder.stop(); stream?.getTracks().forEach(track => track.stop()); exporting = false; disabled.forEach(([element, wasDisabled]) => { element.disabled = wasDisabled; }); $('export').textContent = 'Export video'; renderTable(); }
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
async function importFiles(files) {
  if (!files.length) return;
  const chosen = [...files];
  if (chosen.some(file => !file.name.toLowerCase().endsWith('.json'))) { notify('Choose extracted .json files. ZIP archives are not supported in this version.', true); return; }
  open('import-dialog'); $('browse').disabled = true; $('browse').textContent = 'Reading history…'; $('import-report').hidden = false; $('import-report').textContent = 'Processing your files locally…';
  let worker;
  try {
    worker = new Worker(new URL('./import-worker.js', import.meta.url), { type: 'module' });
    const result = await new Promise((resolve, reject) => {
      worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve(data);
      worker.onerror = () => reject(new Error('The import could not finish. Try a smaller listening-history JSON file.'));
      worker.postMessage({ files: chosen, existing: savedEvents });
    });
    if (!result.reports.some(r => r.accepted)) throw new Error('No music listening events found. Choose Spotify streaming-history JSON files, rather than account or playlist files.');
    savedEvents = result.events;
    let persisted = true;
    try { if (db) await dbWrite('events', savedEvents); else persisted = false; } catch { persisted = false; }
    useSource('import');
    const summary = result.reports.reduce((sum, r) => ({ read: sum.read + r.read, accepted: sum.accepted + r.accepted, duplicates: sum.duplicates + r.duplicates, excluded: sum.excluded + r.nonMusic + r.invalid }), { read: 0, accepted: 0, duplicates: 0, excluded: 0 });
    const report = `${integer.format(summary.accepted - summary.duplicates)} new music events · ${integer.format(summary.duplicates)} overlapping events skipped · ${integer.format(summary.excluded)} non-music or invalid records excluded. ${persisted ? 'Saved on this device.' : 'Storage unavailable; kept for this session only.'}`;
    $('import-report').textContent = report;
    const view = document.createElement('button'); view.className = 'button primary wide'; view.textContent = 'Explore my history'; view.onclick = () => close('import-dialog'); $('import-report').append(view);
    notify(report);
  } catch (error) { $('import-report').textContent = error.message; notify(error.message, true); }
  finally { worker?.terminate(); $('browse').disabled = false; $('browse').textContent = 'Choose JSON files'; $('files').value = ''; }
}
function renderSpotify() {
  const { current, previous } = snapshotPair(snapshots, $('time-range').value);
  updateConnection();
  $('spotify-title').textContent = dimension === 'tracks' ? 'Top tracks' : 'Top artists';
  $('refresh').disabled = spotifyLoading || !isConnected();
  $('time-range').disabled = spotifyLoading;
  $('summary-stats').hidden = !current;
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
  spotifyModel = rankingLines(snapshots, $('time-range').value, dimension); hiddenSpotify.clear(); spotifyFocus = null;
  $('spotify-ranking').hidden = chartView === 'line';
  $('spotify-line-view').hidden = chartView !== 'line' || !rows.length;
  $('spotify-inspector').hidden = true;
  $('spotify-line-note').textContent = spotifyModel.times.length < 2 ? 'One saved day. More daily snapshots will show how your rankings change.' : 'Latest top five across ' + spotifyModel.times.length + ' saved days. Gaps mean an item was outside the saved top list.';
  renderLegend('spotify-legend', spotifyModel, hiddenSpotify, paintSpotify);
  $('spotify-line-body').replaceChildren(...spotifyModel.times.flatMap((time, index) => spotifyModel.series.map(series => {
    const row = document.createElement('tr');
    for (const text of [utcDate(time), series.name, series.values[index] ?? 'Not in saved top list']) { const cell = document.createElement('td'); cell.textContent = text; row.append(cell); }
    return row;
  })));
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
function openConnect() { $('connected-actions').hidden = !isConnected(); $('setup-details').open = !isConnected(); $('redirect').textContent = redirectUri(); open('connect-dialog'); }
async function refreshSpotify() {
  if (spotifyLoading || !isConnected()) return;
  spotifyLoading = true; if (source === 'spotify') renderSpotify();
  const timeRange = $('time-range').value;
  let failure = '';
  try {
    const snapshot = await captureRankings(timeRange);
    snapshots = [...snapshots.filter(s => !(s.date.slice(0, 10) === snapshot.date.slice(0, 10) && s.timeRange === timeRange)), snapshot].slice(-365);
    if (!snapshot.savedLocally) notify('Rankings loaded for this session. Browser storage is unavailable, so this snapshot could not be saved.');
  } catch (error) { failure = error.message; }
  finally {
    spotifyLoading = false;
    if (source === 'spotify') { renderSpotify(); if (failure) $('spotify-status').textContent = failure + (snapshotPair(snapshots, timeRange).current ? ' Showing your saved rankings.' : ''); }
  }
}
function openSpotify() { close('connect-dialog'); useSource('spotify'); }
for (const id of ['connect-top', 'connect-empty']) $(id).onclick = openConnect;
$('import-top').onclick = () => open('import-dialog');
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
  dimension = button.dataset.dimension; updateTabs(); update();
};
for (const next of ['minutes', 'plays']) $('metric-' + next).onclick = () => {
  metric = next;
  for (const value of ['minutes', 'plays']) { $('metric-' + value).classList.toggle('selected', value === metric); $('metric-' + value).setAttribute('aria-pressed', value === metric); }
  update();
};
for (const id of ['start', 'end', 'mode', 'private']) $(id).onchange = update;
$('scrubber').oninput = event => { stop(); setProgress(Number(event.target.value) / 1000); };
$('play').onclick = () => { if (playing) { stop(); renderTable(); return; } if (progress >= 1) setProgress(0); playing = true; lastTick = performance.now(); $('play').textContent = 'Ⅱ'; $('play').setAttribute('aria-label', 'Pause animation'); animation = requestAnimationFrame(tick); };
document.addEventListener('visibilitychange', () => { if (document.hidden && playing) { stop(); renderTable(); } });
new ResizeObserver(paint).observe(canvas);
new ResizeObserver(paintSpotify).observe($('spotify-chart'));
bindInspector('chart', 'history-inspector', () => historyModel, hiddenHistory, paint, index => { historyFocus = index; });
bindInspector('spotify-chart', 'spotify-inspector', () => spotifyModel, hiddenSpotify, paintSpotify, index => { spotifyFocus = index; });
$('theme').value = document.documentElement.dataset.theme;
$('theme').onchange = event => { document.documentElement.dataset.theme = event.target.value; try { localStorage.setItem('wg-theme', event.target.value); } catch {} renderLegend('history-legend', historyModel, hiddenHistory, paint); renderLegend('spotify-legend', spotifyModel, hiddenSpotify, paintSpotify); paint(); paintSpotify(); };
$('export').onclick = exportVideo;
$('download-csv').onclick = () => {
  const quote = value => '"' + String(/^[=+@\-\t\r]/.test(String(value)) ? "'" + value : value).replace(/"/g, '""') + '"';
  const lines = [(chartView === 'line' ? ['date_utc', 'name', metric] : ['date_utc', 'rank', 'name', metric]).map(quote).join(',')];
  if (chartView === 'line') historyModel.times.forEach((time, index) => historyModel.series.filter(series => !hiddenHistory.has(series.id)).forEach(series => lines.push([utcDate(time), series.name, series.values[index].toFixed(metric === 'plays' && dimension !== 'genres' ? 0 : 3)].map(quote).join(','))));
  else for (const frame of frames) frame.items.slice(0, 20).forEach((item, i) => lines.push([utcDate(frame.time), i + 1, item.name, item.value.toFixed(metric === 'plays' && dimension !== 'genres' ? 0 : 3)].map(quote).join(',')));
  download(new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }), 'wrapped-graphed-' + dimension + '-' + chartView + '.csv');
};
$('browse').onclick = () => $('files').click();
$('files').onchange = event => importFiles(event.target.files);
$('drop-zone').ondragover = event => { event.preventDefault(); $('drop-zone').classList.add('dragover'); };
$('drop-zone').ondragleave = () => $('drop-zone').classList.remove('dragover');
$('drop-zone').ondrop = event => { event.preventDefault(); $('drop-zone').classList.remove('dragover'); if (!$('browse').disabled) importFiles(event.dataTransfer.files); };
$('genre-map').onclick = () => { $('genre-info').textContent = Object.keys(userGenres).length + ' artist mappings saved. Demo history uses its own example mapping.'; open('genre-dialog'); };
$('choose-genres').onclick = () => $('genre-file').click();
$('genre-file').onchange = async event => {
  try {
    const file = event.target.files[0]; if (!file) return;
    if (file.size > 5 * 1024 * 1024) throw new Error('Genre mapping files must be under 5 MB.');
    userGenres = validateGenreMap(JSON.parse(await file.text()));
    let persisted = false; try { if (db) { await dbWrite('genres', userGenres); persisted = true; } } catch {}
    close('genre-dialog'); update(); notify(Object.keys(userGenres).length + ' artist genre mappings loaded.' + (persisted ? '' : ' Session only: local storage unavailable.'));
  } catch (error) { notify('Genre mapping: ' + error.message, true); }
  finally { $('genre-file').value = ''; }
};
try { $('client-id').value = localStorage.getItem('wg-client-id') || ''; } catch {}
$('authorize').onclick = async () => {
  $('auth-error').hidden = true;
  try { const clientId = $('client-id').value.trim(); await authorize(clientId); localStorage.setItem('wg-client-id', clientId); }
  catch (error) { $('auth-error').textContent = error.message; $('auth-error').hidden = false; }
};
$('copy-redirect').onclick = async () => { try { await navigator.clipboard.writeText(redirectUri()); $('copy-redirect').textContent = 'Copied'; } catch { $('copy-redirect').textContent = 'Select and copy the URI above'; } };
$('favorites').onclick = openSpotify;
$('refresh').onclick = refreshSpotify;
$('time-range').onchange = () => { try { localStorage.setItem('wg-window', $('time-range').value); } catch {} renderSpotify(); if (isConnected()) refreshSpotify(); };
$('disconnect').onclick = () => {
  disconnect(); snapshots = []; close('connect-dialog'); updateConnection();
  if (source === 'spotify') renderSpotify();
  notify('Spotify disconnected. Saved ranking snapshots and session tokens were deleted.');
};
$('clear-footer').onclick = () => open('clear-dialog');
$('confirm-clear').onclick = async () => {
  try {
    if (db) await new Promise((resolve, reject) => { const tx = db.transaction('data', 'readwrite'); tx.objectStore('data').clear(); tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); });
    disconnect(); localStorage.removeItem('wg-client-id'); localStorage.removeItem('wg-source'); localStorage.removeItem('wg-window'); $('client-id').value = ''; $('time-range').value = 'short_term'; savedEvents = []; userGenres = {}; snapshots = [];
    $('import-report').replaceChildren(); $('import-report').hidden = true;
    close('clear-dialog'); useSource('spotify', { refresh: false, remember: false }); notify('Saved listening data and Spotify connection cleared.');
  } catch { close('clear-dialog'); notify('Could not clear browser storage. Use your browser’s site-data settings to remove it.', true); }
};
useSource('spotify', { refresh: false, remember: false });
try { db = await openDatabase(); savedEvents = await dbRead('events') || []; userGenres = await dbRead('genres') || {}; }
catch (error) { notify(error.message, true); }
try {
  const justConnected = await finishAuthorization();
  let preferred; try { preferred = localStorage.getItem('wg-source'); } catch {}
  useSource(justConnected ? 'spotify' : chooseSource({ connected: isConnected(), hasSnapshot: snapshots.length > 0, hasHistory: savedEvents.length > 0, preferred }), { remember: justConnected });
}
catch (error) { notify(error.message, true); openConnect(); $('auth-error').textContent = error.message; $('auth-error').hidden = false; }
