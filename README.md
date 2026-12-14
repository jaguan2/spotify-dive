# Spotify Dive

Explore your most played music, active listening hours and weekdays, genre breakdowns, and changes over time with line charts and animated bar chart races. Connect Spotify to save daily artist and track rankings, or import Spotify listening-history JSON to chart past listening. Add your own genre labels in the app. Listening data stays in your browser.

## Tech stack

- HTML, CSS, and vanilla JavaScript
- Canvas and MediaRecorder for charts and video exports
- Spotify Web API with OAuth PKCE
- Browser storage for saved data
- Node.js 20+ for the local server and tests

## Getting started

Install Node.js 20 or later, then run:

```sh
git clone https://github.com/jaguan2/spotify-dive.git
cd spotify-dive
npm start
```

Open [http://127.0.0.1:4173/](http://127.0.0.1:4173/). No package installation, build step, or `.env` file is needed.

Import your Spotify listening-history JSON files to get started. To connect Spotify, create an app in the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard), add `http://127.0.0.1:4173/` as its redirect URI, and enter its public Client ID in **Connect Spotify**. No client secret is required.

Run tests with `npm test`.
