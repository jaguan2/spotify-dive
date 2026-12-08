# Spotify Dive

Spotify Dive is the source for Wrapped Graphed, a dependency-free browser app for exploring listening changes with line charts and animated bar chart races. Connect Spotify for current top-item rankings, or import Spotify listening-history JSON for historical artists, tracks, and genre charts.

The main page shows connected Spotify rankings automatically after login, including the actual top artist, top track, and selected ranking window. Saved snapshots are shown on reload even when the tab's Spotify session has ended; reconnect to refresh them. Artists and tracks share the same main view, with position changes shown when a prior day's snapshot exists. Listening minutes and play counts appear only for imported or explicitly selected demo history. The Data source selector switches among Spotify, imported history, and the labeled demo.

Appearance has light and dark options, saved on this device. The initial theme follows the system preference. Both the chart and its video export use the selected theme. The interface uses a plain text title without a logo icon.

## Line charts

Use **Chart format** to switch views. Imported and demo history open in Line chart format, with Bar race still available. Lines show the five artists, tracks, or genres with the highest peak values in the selected range, using the same minutes/plays, date, rolling/cumulative, and private-session filters. Click a legend name to hide or show a series. Point at the chart, or focus it and press Left/Right, to inspect values by date. Line-chart videos include a legend; line CSV exports the visible series, including zero-listening frames.

For Spotify, choose Line chart instead of Ranked list to see the latest top five move through saved daily rankings in the selected window. Rank one is at the top. Actual snapshot dates set the horizontal positions; only the latest observation per UTC day is used, and different ranking windows are never mixed. Missing items leave gaps rather than receiving an invented rank. A single saved day displays points and explains that more daily snapshots are needed for a trend. The line chart has a data table. This does not fetch past days that were never recorded. Chart-format preferences are saved separately for Spotify and listening history.

## Run locally

Requires Node.js 20 or later. No package installation or build step is needed.

```sh
cd spotify-dive
npm start
```

Open **http://127.0.0.1:4173/**. Use the explicit IP address: Spotify does not accept `localhost` redirect URIs. `npm test` runs the data and OAuth tests.

## Try Spotify OAuth

1. Open https://developer.spotify.com/dashboard and create a Web API app.
2. Add **http://127.0.0.1:4173/** as an exact redirect URI for local use. For the hosted version, use the exact URI displayed in its Connect Spotify dialog. The trailing slash matters.
3. The app owner needs Spotify Premium. Development mode currently permits up to five authenticated users; add your listening account under Users and Access when required.
4. Copy the public **Client ID** into the app's Connect Spotify dialog. Do not enter a client secret.
5. Continue to Spotify and approve read access to top artists and tracks (`user-top-read`).

Authorization Code with PKCE uses S256, a random state value, a ten-minute callback lifetime, and exact redirect matching. Tokens and the verifier stay in sessionStorage. The public Client ID and daily ranking snapshots stay in localStorage. Disconnect deletes tokens and ranking snapshots; Clear saved data also deletes imports, genres, and the Client ID. Users can revoke authorization at https://www.spotify.com/account/apps/.

The API supplies affinity rankings for approximately four weeks, six months, and one year. These are not personal play counts or historical monthly rankings. Snapshots are captured when the user requests a refresh, at most one per UTC day per window (365 total retained). This prototype displays current rankings and stores snapshots; it does not run a background collector or animate API ranks as listening counts. Real Spotify authorization requires a user-created Client ID and user consent; automated tests use mocked endpoints.

Spotify access and policy constraints remain relevant before a public rollout. In particular, Developer Policy III.13 restricts derived listening analytics. This prototype does not establish that ongoing analytics, snapshots, or imported-data analysis are exempt. Confirm the proposed use with Spotify before commercial/public distribution.

## Import history

Request **Extended Streaming History** at https://www.spotify.com/account/privacy/. Extract the downloaded ZIP, then select the listening JSON files together. This version accepts JSON, not ZIP archives, up to 100 MB per file.

Supported formats:

- Extended: `ts`, `ms_played`, `master_metadata_track_name`, `master_metadata_album_artist_name`, optional `spotify_track_uri` and `incognito_mode`.
- Account export: `endTime`, `msPlayed`, `trackName`, `artistName`. Offset-free account timestamps are interpreted as UTC, as specified by Spotify.

The import worker retains only normalized music fields, never IP addresses, usernames, or other technical metadata. Records without artist/track names and invalid timestamps/durations are excluded and reported. Normalized history is saved in IndexedDB on this device; if storage is unavailable, the app reports session-only use.

Overlap detection uses timestamp, duration, URI, names, and private-session status. Identical repeated records within a file retain their multiplicity; overlapping files use the maximum observed multiplicity. Records that differ across export formats or Spotify metadata revisions cannot reliably be matched and may duplicate. Track URIs distinguish recordings; tracks without IDs use artist plus title. Artist attribution follows the artist name in the export; featured-artist weighting is not reconstructed.

All dates and monthly frames use UTC, including month boundaries. Minutes sum actual `ms_played`; qualifying plays require **more than 30,000 ms**. Private-session inclusion is selectable when flags exist. Charts support cumulative totals within the chosen range and rolling 30-day windows clipped to that range. Monthly frames are linearly interpolated in time with eased bar movements; interpolated values are animation, not additional observed listens. Empty months are retained. CSV contains actual frame totals. Synthetic demo history is always labeled.

## Genres

Genres are not included in Spotify history. Import a JSON object mapping exact artist names to genre arrays using Add genre mapping:

```json
{"SZA":["R&B"],"Charli xcx":["Pop","Electronic"]}
```

These are user-provided classifications, not Spotify Wrapped genres. Listening is split equally among an artist's tags, and unmapped artists appear as Unclassified. Classification coverage is shown as a percentage of listening minutes. A separate example mapping is used only for the demo.

## Video and data export

Export video records the chart locally at 1440 × 820 using canvas and MediaRecorder, producing WebM at the selected 15/30/60-second duration. Chrome or Edge is recommended. Keep the tab visible during recording. This version does not export MP4 or add music. CSV exports the visible line series or the top-20 bar-race frame rankings; user-controlled labels are escaped for spreadsheet formulas.

## Deployment

The static app is in `dist/`. `.openai/hosting.json` identifies its private Site. No environment variables, backend, or client secret are required. User imports, rankings, and credentials are never part of deployed source.

## Research

- Export fields: https://support.spotify.com/us/article/understanding-your-data/
- PKCE: https://developer.spotify.com/documentation/web-api/tutorials/code-pkce-flow
- Redirect URI rules: https://developer.spotify.com/documentation/web-api/concepts/redirect_uri
- Top items: https://developer.spotify.com/documentation/web-api/reference/get-users-top-artists-and-tracks
- API quotas: https://developer.spotify.com/documentation/web-api/concepts/quota-modes
- Policy: https://developer.spotify.com/policy
- Wrapped methodology: https://newsroom.spotify.com/2026-12-02/wrapped-explained-listening-receipts/

This is an independent app, not affiliated with Spotify. It does not promise exact reproduction of Wrapped's filtering or ranking methodology.
