const DAY = 86400000;
const PRESETS = new Set(['all', '30', '90', 'year']);

function dateStart(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) throw new Error('Enter valid dates in YYYY-MM-DD format.');
  const time = Date.parse(value + 'T00:00:00.000Z');
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value) throw new Error('Enter valid calendar dates in YYYY-MM-DD format.');
  return time;
}

export function parseHistoryRange(startDate, endDate) {
  if (!startDate || !endDate || (typeof startDate === 'string' && !startDate.trim()) || (typeof endDate === 'string' && !endDate.trim())) throw new Error('Choose a start and end date.');
  const start = dateStart(typeof startDate === 'string' ? startDate.trim() : startDate);
  const endDay = dateStart(typeof endDate === 'string' ? endDate.trim() : endDate);
  if (start > endDay) throw new Error('The start date must be on or before the end date.');
  return { start, end: endDay + DAY - 1 };
}

export function presetHistoryRange(events, preset) {
  if (!PRESETS.has(preset)) throw new Error('Choose All time, Last 30 days, Last 90 days, or Latest year.');
  let earliest = Infinity, latest = -Infinity;
  for (const event of events || []) {
    const time = event?.time;
    if (!Number.isFinite(time) || !Number.isFinite(new Date(time).getTime())) continue;
    earliest = Math.min(earliest, time); latest = Math.max(latest, time);
  }
  if (!Number.isFinite(latest)) return { startDate: '', endDate: '' };
  const endDate = new Date(latest).toISOString().slice(0, 10);
  const lastDay = dateStart(endDate);
  let firstDay;
  if (preset === 'all') firstDay = dateStart(new Date(earliest).toISOString().slice(0, 10));
  else if (preset === 'year') firstDay = dateStart(endDate.slice(0, 4) + '-01-01');
  else firstDay = lastDay - (Number(preset) - 1) * DAY;
  return { startDate: new Date(firstDay).toISOString().slice(0, 10), endDate };
}

export function lineDataRows(model, hidden = new Set()) {
  const series = (model?.series || []).filter(item => !hidden.has(item.id));
  const times = (model?.times || []).map((time, index) => ({ time, index })).sort((a, b) => a.time - b.time);
  return times.flatMap(({ time, index }) => series.map(item => ({ time, id: item.id, name: item.name, value: item.values[index] })));
}

const searchable = value => String(value ?? '').normalize('NFKC').toLocaleLowerCase();
export function filterFavorites(items, query) {
  const match = searchable(query).trim();
  return items.map((item, index) => ({ ...item, rank: index + 1 })).filter(item => !match || searchable(item.name).includes(match) || searchable(item.artist).includes(match));
}
