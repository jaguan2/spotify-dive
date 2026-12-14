// Activity uses the export's recorded end time, in the chosen display time zone.
export function listeningOverview(events, { genres = {}, timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone, start = -Infinity, end = Infinity, includePrivate = true, metric = 'plays' } = {}) {
  const clock = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', hour: '2-digit', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit' });
  const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, minutes: 0, plays: 0 }));
  const days = weekdays.map(name => ({ name, minutes: 0, plays: 0 }));
  const artists = new Map(), tracks = new Map(), tags = new Map(), activeDates = new Set();
  let minutes = 0, plays = 0, classifiedMinutes = 0, eventCount = 0;
  function add(map, id, name, amount, playCount, artist) {
    const item = map.get(id) || { id, name, artist, minutes: 0, plays: 0 };
    item.minutes += amount; item.plays += playCount; map.set(id, item);
  }
  for (const event of events) {
    if (event.time < start || event.time > end || (!includePrivate && event.private) || !Number.isFinite(event.time) || !Number.isFinite(event.ms) || event.ms <= 0) continue;
    const amount = event.ms / 60000, playCount = event.ms > 30000 ? 1 : 0;
    minutes += amount; plays += playCount; eventCount++;
    add(artists, event.artist, event.artist, amount, playCount);
    add(tracks, event.uri || JSON.stringify([event.artist, event.track]), event.track, amount, playCount, event.artist);
    const parts = Object.fromEntries(clock.formatToParts(event.time).map(part => [part.type, part.value]));
    activeDates.add(`${parts.year}-${parts.month}-${parts.day}`);
    const hour = hours[Number(parts.hour)], day = days[weekdays.indexOf(parts.weekday)];
    hour.minutes += amount; hour.plays += playCount;
    day.minutes += amount; day.plays += playCount;
    const mapped = Array.isArray(genres[event.artist]) ? [...new Set(genres[event.artist])] : [];
    if (mapped.length) classifiedMinutes += amount;
    for (const name of mapped.length ? mapped : ['Unclassified']) add(tags, name, name, amount / (mapped.length || 1), playCount / (mapped.length || 1));
  }
  const ranked = map => [...map.values()].filter(item => metric === 'minutes' || item.plays > 0).sort((a, b) => b[metric] - a[metric] || b.minutes - a.minutes || a.id.localeCompare(b.id));
  const peak = items => [...items].filter(item => item.minutes > 0).sort((a, b) => b.minutes - a.minutes)[0] || null;
  return {
    minutes, plays, eventCount, activeDays: activeDates.size, artistCount: artists.size, trackCount: tracks.size, timeZone,
    artists: ranked(artists), tracks: ranked(tracks), hours, days, peakHour: peak(hours), peakDay: peak(days),
    genres: [...tags.values()].sort((a, b) => b.minutes - a.minutes || a.id.localeCompare(b.id)),
    classifiedMinutes,
  };
}
