import { normalizeRecords, mergeEvents } from './core.js';
self.onmessage = async ({ data: { files, existing } }) => {
  try {
    let events = existing;
    const reports = [];
    for (const file of files) {
      if (file.size > 100 * 1024 * 1024) throw new Error(`${file.name} exceeds the 100 MB per-file limit. Split the JSON before importing.`);
      let parsed;
      try { parsed = JSON.parse(await file.text()); } catch { throw new Error(`${file.name} is not valid JSON. Extract JSON files from Spotify's ZIP first.`); }
      const normalized = normalizeRecords(parsed);
      const merged = mergeEvents(events, normalized.events);
      events = merged.events;
      reports.push({ name: file.name, ...normalized.report, duplicates: merged.duplicates });
    }
    self.postMessage({ events, reports });
  } catch (error) { self.postMessage({ error: error.message }); }
};
