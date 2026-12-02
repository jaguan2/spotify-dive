import { makeFrames, demoEvents, DEMO_GENRES, validateGenreMap } from './core.js';
import { authorize, finishAuthorization, redirectUri, isConnected, disconnect, captureRankings } from './spotify.js';

const $ = id => document.getElementById(id);
const integer = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
const monthFormat = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const dayFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const colors = ['#a9c96b', '#9f8acb', '#6eaaa1', '#e3aa79', '#9cadde', '#d192aa', '#c3b75d', '#77ad88', '#b5a2c4', '#8bb6bf', '#dc9276', '#88a493'];
let events = demoEvents(), savedEvents = [], userGenres = {}, source = 'demo';
let frames = [], dimension = 'artists', metric = 'minutes', progress = 1, playing = false, lastTick = 0, animation = 0, exporting = false;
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
  try {
    if (!$('start').value || !$('end').value) return;
    const start = Date.parse($('start').value + 'T00:00:00Z');
    const end = Date.parse($('end').value + 'T23:59:59.999Z');
    frames = makeFrames(events, { dimension, metric, mode: $('mode').value, start, end, genres: source === 'demo' ? DEMO_GENRES : userGenres, includePrivate: $('private').checked });
    const selected = selectedEvents();
    $('minutes').textContent = integer.format(selected.reduce((sum, e) => sum + e.ms / 60000, 0));
    $('artists').textContent = integer.format(new Set(selected.map(e => e.artist)).size);
    $('period').textContent = `${monthFormat.format(start)} – ${monthFormat.format(end)}`;
    $('event-count').textContent = `${integer.format(selected.length)} listening events`;
    $('first-date').textContent = monthFormat.format(start).toUpperCase();
    $('last-date').textContent = monthFormat.format(end).toUpperCase();
    $('chart-title').textContent = { artists: 'Artists on repeat', tracks: 'Tracks that stayed', genres: 'Your shifting sound' }[dimension];
    let note = `${source === 'demo' ? 'Synthetic sample data' : 'Imported history'} · Monthly frames · UTC`;
    if (metric === 'plays') note += ' · Plays > 30 sec';
    if (dimension === 'genres') {
      const mapping = source === 'demo' ? DEMO_GENRES : userGenres;
      const total = selected.reduce((n, e) => n + e.ms, 0);
      const known = selected.reduce((n, e) => n + (Array.isArray(mapping[e.artist]) && mapping[e.artist].length ? e.ms : 0), 0);
      note = `${source === 'demo' ? 'Demo genre mapping' : 'Your genre mapping'} · ${total ? Math.round(known / total * 100) : 0}% of minutes classified · Split equally · UTC`;
    }
    $('chart-note').textContent = note;
    $('table-unit').textContent = metric === 'minutes' ? 'Minutes' : 'Plays';
    $('empty-chart').hidden = frames.some(f => f.items.length);
    $('play').disabled = !frames.some(f => f.items.length) || frames.length < 2;
    $('export').disabled = $('play').disabled;
    setProgress(1);
  } catch (error) { notify(error.message, true); }
}
function useSource(next) {
  source = next;
  events = source === 'demo' ? demoEvents() : savedEvents;
  $('source-status').replaceChildren(document.createTextNode(source === 'demo' ? 'Sample data' : 'Your imported history'));
  $('data-help').textContent = source === 'demo' ? 'You’re exploring a made-up listening history. Connect Spotify for your current favorites, or import JSON to replay your own eras.' : 'Your imported listening history stays on this device. Add newer files at any time to extend your timeline.';
  if (events.length) { $('start').value = utcDate(events[0].time); $('end').value = utcDate(events.at(-1).time); }
  update();
}
function shorten(ctx, text, max) {
  if (ctx.measureText(text).width <= max) return text;
  while (text.length && ctx.measureText(text + '…').width > max) text = text.slice(0, -1);
  return text + '…';
}
function draw(target, position) {
  const ctx = target.getContext('2d');
  const width = target === canvas ? target.clientWidth : 1440;
  const height = target === canvas ? target.clientHeight : 820;
  if (!width || !height) return;
  const ratio = target === canvas ? Math.min(devicePixelRatio || 1, 2) : 1;
  if (target.width !== Math.round(width * ratio) || target.height !== Math.round(height * ratio)) { target.width = Math.round(width * ratio); target.height = Math.round(height * ratio); }
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.fillStyle = '#eef1e9'; ctx.fillRect(0, 0, width, height);
  if (!frames.length) return;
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
  ctx.fillStyle = '#56705a'; ctx.font = `${mobile ? 8 : 10 * scale}px ui-monospace, monospace`; ctx.textAlign = 'left';
  ctx.fillText(source === 'demo' ? 'SAMPLE LISTENING HISTORY' : 'YOUR LISTENING HISTORY', 12 * scale, 22 * scale);
  ctx.fillStyle = '#234a33'; ctx.font = `600 ${mobile ? 19 : 25 * scale}px system-ui`; ctx.textAlign = 'right';
  ctx.fillText(monthFormat.format(before.time + (after.time - before.time) * fraction), width - 12 * scale, 24 * scale);
  ctx.strokeStyle = '#d9e1d3'; ctx.lineWidth = 1;
  for (let tick = 0; tick <= 4; tick++) {
    const x = left + available * tick / 4;
    ctx.beginPath(); ctx.moveTo(x, top - 7); ctx.lineTo(x, height - bottom + 2); ctx.stroke();
    if (tick) { ctx.font = `${mobile ? 8 : 10 * scale}px ui-monospace, monospace`; ctx.fillStyle = '#74856c'; ctx.textAlign = 'center'; ctx.fillText(formatValue(max * tick / 4), x, height - 9 * scale); }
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
    ctx.textAlign = 'right'; ctx.fillStyle = '#23392b'; ctx.font = `500 ${mobile ? 11 : 13 * scale}px system-ui`;
    ctx.fillText(shorten(ctx, (first || second).name, labelWidth - 19 * scale), left - 10 * scale, y + row * .45);
    ctx.textAlign = 'left'; ctx.fillStyle = '#3e5a41'; ctx.font = `${mobile ? 9 : 11 * scale}px ui-monospace, monospace`;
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
    download(new Blob(chunks, { type: 'video/webm' }), `wrapped-graphed-${dimension}.webm`);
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
function openConnect() { $('connected-actions').hidden = !isConnected(); $('setup-details').open = !isConnected(); $('redirect').textContent = redirectUri(); open('connect-dialog'); }
async function refreshSpotify() {
  $('refresh').disabled = true; $('time-range').disabled = true; $('spotify-status').textContent = 'Loading your Spotify rankings…';
  $('spotify-artists').replaceChildren(); $('spotify-tracks').replaceChildren(); $('snapshot-info').textContent = '';
  try {
    const snapshot = await captureRankings($('time-range').value);
    for (const [key, list] of [['artists', 'spotify-artists'], ['tracks', 'spotify-tracks']]) {
      $(list).replaceChildren(...snapshot[key].slice(0, 20).map(item => {
        const li = document.createElement('li');
        // Only link to Spotify's own content pages, even if a response is malformed.
        const validUrl = typeof item.url === 'string' && item.url.startsWith('https://open.spotify.com/');
        const title = document.createElement(validUrl ? 'a' : 'span'); title.textContent = item.name;
        if (validUrl) { title.href = item.url; title.target = '_blank'; title.rel = 'noopener noreferrer'; }
        li.append(title);
        if (item.artist) { const small = document.createElement('small'); small.textContent = item.artist; li.append(small); }
        return li;
      }));
    }
    const saved = JSON.parse(localStorage.getItem('wg-snapshots') || '[]').filter(s => s.timeRange === snapshot.timeRange);
    $('spotify-status').textContent = snapshot.artists.length || snapshot.tracks.length ? 'Updated ' + dayFormat.format(Date.now()) : 'Spotify has no top items for this window yet.';
    $('snapshot-info').textContent = `${saved.length} daily snapshot${saved.length === 1 ? '' : 's'} saved for this window, on this device. Spotify supplies ranks, not listening counts. Import JSON to create a historical race.`;
  } catch (error) { $('spotify-status').textContent = error.message; }
  finally { $('refresh').disabled = false; $('time-range').disabled = false; }
}
function openSpotify() { close('connect-dialog'); open('spotify-dialog'); refreshSpotify(); }
for (const id of ['connect-side', 'connect-bottom']) $(id).onclick = openConnect;
for (const id of ['import-side', 'import-top']) $(id).onclick = () => open('import-dialog');
for (const id of ['import-instead', 'spotify-import']) $(id).onclick = () => { close('connect-dialog'); close('spotify-dialog'); open('import-dialog'); };
$('demo').onclick = () => { useSource('demo'); notify('Showing synthetic sample data. Import your own files or connect Spotify when you’re ready.'); };
$('source-status').onclick = () => source === 'demo' && savedEvents.length ? useSource('import') : open('import-dialog');
for (const button of document.querySelectorAll('[data-dimension]')) button.onclick = () => {
  dimension = button.dataset.dimension;
  for (const item of document.querySelectorAll('[data-dimension]')) { const active = item === button; item.classList.toggle('active', active); item.setAttribute('aria-pressed', active); }
  update();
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
$('export').onclick = exportVideo;
$('download-csv').onclick = () => {
  // Neutralize spreadsheet formulas in user-controlled labels.
  const quote = value => '"' + String(/^[=+@\-\t\r]/.test(String(value)) ? "'" + value : value).replace(/"/g, '""') + '"';
  const lines = [['date_utc', 'rank', 'name', metric].map(quote).join(',')];
  for (const frame of frames) frame.items.slice(0, 20).forEach((item, i) => lines.push([utcDate(frame.time), i + 1, item.name, item.value.toFixed(metric === 'plays' && dimension !== 'genres' ? 0 : 3)].map(quote).join(',')));
  download(new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }), `wrapped-graphed-${dimension}.csv`);
};
$('browse').onclick = () => $('files').click();
$('files').onchange = event => importFiles(event.target.files);
$('drop-zone').ondragover = event => { event.preventDefault(); $('drop-zone').classList.add('dragover'); };
$('drop-zone').ondragleave = () => $('drop-zone').classList.remove('dragover');
$('drop-zone').ondrop = event => { event.preventDefault(); $('drop-zone').classList.remove('dragover'); if (!$('browse').disabled) importFiles(event.dataTransfer.files); };
$('genre-map').onclick = () => { $('genre-info').textContent = `${Object.keys(userGenres).length} artist mappings saved. Demo data uses its own example mapping.`; open('genre-dialog'); };
$('choose-genres').onclick = () => $('genre-file').click();
$('genre-file').onchange = async event => {
  try {
    const file = event.target.files[0]; if (!file) return;
    if (file.size > 5 * 1024 * 1024) throw new Error('Genre mapping files must be under 5 MB.');
    const parsed = validateGenreMap(JSON.parse(await file.text()));
    userGenres = parsed;
    let persisted = false; try { if (db) { await dbWrite('genres', userGenres); persisted = true; } } catch {}
    close('genre-dialog'); update(); notify(`${Object.keys(userGenres).length} artist genre mappings loaded.${persisted ? '' : ' Session only: local storage unavailable.'}`);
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
$('time-range').onchange = refreshSpotify;
$('disconnect').onclick = () => { disconnect(); $('spotify-artists').replaceChildren(); $('spotify-tracks').replaceChildren(); $('snapshot-info').textContent = ''; close('connect-dialog'); notify('Spotify disconnected. Saved ranking snapshots and session tokens were deleted.'); };
for (const id of ['clear', 'clear-footer']) $(id).onclick = () => open('clear-dialog');
$('confirm-clear').onclick = async () => {
  try {
    if (db) await new Promise((resolve, reject) => { const tx = db.transaction('data', 'readwrite'); tx.objectStore('data').clear(); tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); });
    disconnect(); localStorage.removeItem('wg-client-id'); $('client-id').value = ''; savedEvents = []; userGenres = {};
    $('spotify-artists').replaceChildren(); $('spotify-tracks').replaceChildren(); $('snapshot-info').textContent = ''; $('import-report').replaceChildren(); $('import-report').hidden = true;
    close('clear-dialog'); useSource('demo'); notify('Saved history, genre mappings, Spotify tokens, and ranking snapshots cleared. Showing the demo.');
  } catch { close('clear-dialog'); notify('Could not clear browser storage. Use your browser’s site-data settings to remove it.', true); }
};
useSource('demo');
try { db = await openDatabase(); savedEvents = await dbRead('events') || []; userGenres = await dbRead('genres') || {}; if (savedEvents.length) useSource('import'); }
catch (error) { notify(error.message, true); }
try { if (await finishAuthorization()) { notify('Spotify connected. Your current rankings are ready to explore.'); openSpotify(); } }
catch (error) { notify(error.message, true); openConnect(); $('auth-error').textContent = error.message; $('auth-error').hidden = false; }
