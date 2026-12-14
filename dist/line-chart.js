export function historyLines(frames, limit = 5) {
  const candidates = new Map();
  for (const frame of frames) for (const item of frame.items) {
    const old = candidates.get(item.id);
    if (!old || item.value > old.peak) candidates.set(item.id, { id: item.id, name: item.name, peak: item.value });
  }
  const selected = [...candidates.values()].sort((a, b) => b.peak - a.peak || a.id.localeCompare(b.id)).slice(0, limit);
  const maps = frames.map(frame => new Map(frame.items.map(item => [item.id, item.value])));
  return { kind: 'value', times: frames.map(frame => frame.time), series: selected.map(item => ({ id: item.id, name: item.name, values: maps.map(values => values.get(item.id) || 0) })) };
}

export function rankingLines(snapshots, timeRange, dimension, limit = 5) {
  const days = new Map();
  for (const snapshot of snapshots) {
    if (snapshot.timeRange !== timeRange || !Number.isFinite(Date.parse(snapshot.date))) continue;
    const day = snapshot.date.slice(0, 10), old = days.get(day);
    if (!old || Date.parse(snapshot.date) > Date.parse(old.date)) days.set(day, snapshot);
  }
  const ordered = [...days.values()].sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
  const key = dimension === 'tracks' ? 'tracks' : 'artists';
  const chosen = (ordered.at(-1)?.[key] || []).slice(0, limit);
  const ranks = ordered.map(snapshot => new Map(snapshot[key].map((item, index) => [item.id, index + 1])));
  return { kind: 'rank', times: ordered.map(snapshot => Date.parse(snapshot.date)), series: chosen.map(item => ({ id: item.id, name: item.artist ? item.name + ' · ' + item.artist : item.name, values: ranks.map(map => map.get(item.id) ?? null) })) };
}

export function nearestTimeIndex(times, time) {
  if (!times.length) return -1;
  let best = 0;
  for (let i = 1; i < times.length; i++) if (Math.abs(times[i] - time) < Math.abs(times[best] - time)) best = i;
  return best;
}

export const lightLineColors = ['#47765e', '#7962a5', '#b16a50', '#4a7d9c', '#a34f77'];
export const darkLineColors = ['#91b8a1', '#b9a7d8', '#e2a88b', '#94b9d0', '#d9a2bd'];

export function lineGeometry(model, width, height, { scale = 1, includeLegend = false } = {}) {
  const left = (width < 500 ? 43 : 66) * scale, right = 22 * scale, top = 58 * scale;
  const bottom = height - (includeLegend ? 132 : 47) * scale;
  const first = model.times[0] ?? 0, last = model.times.at(-1) ?? first;
  return { left, right, top, bottom, plotWidth: Math.max(1, width - left - right), plotHeight: Math.max(1, bottom - top), first, last };
}

const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
const month = new Intl.DateTimeFormat('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' });
const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const clock = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit', timeZone: 'UTC' });
function fit(ctx, text, width) { if (ctx.measureText(text).width <= width) return text; while (text.length && ctx.measureText(text + '…').width > width) text = text.slice(0, -1); return text ? text + '…' : ''; }
function niceMax(value) { if (!value) return 1; const step = 10 ** Math.floor(Math.log10(value)); return ([1, 2, 5, 10].find(n => n * step >= value) || 10) * step; }

export function drawLines(ctx, model, { width, height, palette, colors, position = 1, hidden = new Set(), focusIndex = null, title = '', scale = 1, includeLegend = false }) {
  const geometry = lineGeometry(model, width, height, { scale, includeLegend });
  const { left, top, bottom, plotWidth, plotHeight, first, last } = geometry;
  const dateLabel = last - first < 86400000 && model.times.length > 1 ? clock : model.kind === 'rank' || last - first <= 93 * 86400000 ? day : month;
  if (!model.times.length) return geometry;
  const shown = model.series.map((series, i) => ({ ...series, color: colors[i % colors.length] })).filter(series => !hidden.has(series.id));
  const maximum = Math.max(model.kind === 'rank' ? 2 : 0, ...shown.flatMap(series => series.values.filter(value => value !== null)));
  const upper = model.kind === 'rank' ? Math.ceil(maximum) : niceMax(maximum);
  const toX = time => first === last ? left + plotWidth / 2 : left + (time - first) / (last - first) * plotWidth;
  const toY = value => model.kind === 'rank' ? top + (value - 1) / (upper - 1) * plotHeight : bottom - value / upper * plotHeight;
  const until = first + (last - first) * Math.max(0, Math.min(1, position));
  const cutoffX = toX(until);
  ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ctx.fillStyle = palette.muted; ctx.font = (12 * scale) + 'px system-ui';
  ctx.fillText(title, 12 * scale, 23 * scale);
  ctx.textAlign = 'right'; ctx.fillStyle = palette.text; ctx.font = '500 ' + (width < 500 ? 16 : 21 * scale) + 'px system-ui';
  ctx.fillText(dateLabel.format(until), width - 12 * scale, 23 * scale);
  const ticks = model.kind === 'rank' ? [...new Set(Array.from({ length: 5 }, (_, i) => Math.round(1 + (upper - 1) * i / 4)))] : Array.from({ length: 5 }, (_, i) => upper * i / 4);
  ctx.lineWidth = 1; ctx.font = (12 * scale) + 'px system-ui';
  for (const value of ticks) {
    const y = toY(value); ctx.strokeStyle = palette.grid; ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(left + plotWidth, y); ctx.stroke();
    ctx.fillStyle = palette.muted; ctx.textAlign = 'right'; ctx.fillText(number.format(value), left - 9 * scale, y);
  }
  const tickCount = Math.min(model.times.length, width < 500 ? 2 : 5);
  const timeIndices = [...new Set(Array.from({ length: tickCount }, (_, i) => tickCount === 1 ? 0 : Math.round(i / (tickCount - 1) * (model.times.length - 1))))];
  for (const index of timeIndices) {
    const x = toX(model.times[index]); ctx.fillStyle = palette.muted;
    ctx.textAlign = index === 0 && model.times.length > 1 ? 'left' : index === model.times.length - 1 && model.times.length > 1 ? 'right' : 'center';
    ctx.fillText(dateLabel.format(model.times[index]), x, bottom + 24 * scale);
  }
  ctx.save(); ctx.beginPath(); ctx.rect(left - 5 * scale, top - 5 * scale, Math.max(1, cutoffX - left + 10 * scale), plotHeight + 10 * scale); ctx.clip();
  for (const series of shown) {
    ctx.strokeStyle = series.color; ctx.lineWidth = 2.3 * scale; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.beginPath();
    let drawing = false;
    series.values.forEach((value, index) => {
      if (value === null) { drawing = false; return; }
      const x = toX(model.times[index]), y = toY(value);
      if (drawing) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      drawing = true;
    }); ctx.stroke();
    series.values.forEach((value, index) => {
      if (value === null || model.times[index] > until) return;
      ctx.fillStyle = series.color; ctx.beginPath(); ctx.arc(toX(model.times[index]), toY(value), (focusIndex === index ? 4 : 2.6) * scale, 0, Math.PI * 2); ctx.fill();
    });
  }
  ctx.restore();
  if (focusIndex !== null && model.times[focusIndex] <= until) {
    const x = toX(model.times[focusIndex]); ctx.strokeStyle = palette.muted; ctx.lineWidth = 1; ctx.setLineDash([3 * scale, 5 * scale]); ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, bottom); ctx.stroke(); ctx.setLineDash([]);
  }
  if (includeLegend) {
    let x = left, y = height - 80 * scale;
    ctx.font = (13 * scale) + 'px system-ui'; ctx.textAlign = 'left';
    for (const series of shown) {
      const label = fit(ctx, series.name, Math.min(330 * scale, plotWidth / 2 - 30 * scale));
      const span = ctx.measureText(label).width + 38 * scale;
      if (x + span > left + plotWidth) { x = left; y += 24 * scale; }
      ctx.strokeStyle = series.color; ctx.lineWidth = 3 * scale; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 15 * scale, y); ctx.stroke();
      ctx.fillStyle = palette.text; ctx.fillText(label, x + 23 * scale, y); x += span;
    }
  }
  return geometry;
}
