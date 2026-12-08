export const windowLabels = { short_term: 'Past 4 weeks', medium_term: 'Past 6 months', long_term: 'Past year' };
export function initialWindow(snapshots, preferred) {
  if (Object.hasOwn(windowLabels, preferred)) return preferred;
  if (snapshots.some(s => s.timeRange === 'short_term')) return 'short_term';
  return [...snapshots].sort((a, b) => Date.parse(b.date) - Date.parse(a.date))[0]?.timeRange || 'short_term';
}

export function chooseSource({ connected = false, hasSnapshot = false, hasHistory = false, preferred } = {}) {
  if (preferred === 'demo') return 'demo';
  if (preferred === 'import' && hasHistory) return 'import';
  if (preferred === 'spotify' && (connected || hasSnapshot)) return 'spotify';
  if (connected || hasSnapshot) return 'spotify';
  return hasHistory ? 'import' : 'spotify';
}

export function snapshotPair(snapshots, timeRange) {
  const matching = snapshots.filter(s => s.timeRange === timeRange && Number.isFinite(Date.parse(s.date))).sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  const current = matching[0] || null;
  const previous = current ? matching.find(s => s.date.slice(0, 10) < current.date.slice(0, 10)) || null : null;
  return { current, previous };
}

export function rankingRows(current, previous, dimension) {
  const key = dimension === 'tracks' ? 'tracks' : 'artists';
  const oldRanks = new Map((previous?.[key] || []).map((item, index) => [item.id, index + 1]));
  return (current?.[key] || []).slice(0, 20).map((item, index) => ({
    ...item, rank: index + 1,
    change: !previous ? null : oldRanks.has(item.id) ? oldRanks.get(item.id) - (index + 1) : 'new'
  }));
}
