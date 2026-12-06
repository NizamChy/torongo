# Torongo

Live TV from around the world, in the browser. Torongo (তরঙ্গ, "wave") lists thousands of free, official
live channels — Bollywood, Hollywood and Bangladesh first — and plays them straight from each broadcaster.

**Live:** https://nizamchy.github.io/torongo/

## How it stays light

Video never passes through this site. The page is static HTML plus two JSON files; the browser plays each
channel's HLS stream directly from the broadcaster. Hosting costs nothing and scales with no servers.

## Channel data

`scripts/build-data.mjs` pulls the open [iptv-org](https://github.com/iptv-org/iptv) database and keeps only
streams a browser on an https page can play:

- https only, no streams that need custom headers
- no paid or subscription networks (`scripts/exclude.json`), no NSFW, no closed channels
- every playlist is fetched once a day: it must load, be HLS, stay on https and allow cross-origin playback

GitHub Actions re-checks every stream daily and redeploys to GitHub Pages.

## Keyboard

| Key | Action |
| --- | --- |
| ↑ / ↓ | previous / next channel |
| 0–9 | type a channel number to jump to it |
| M | mute / unmute |
| F | full screen |

## Develop

```bash
npm install
npm run data        # fetch + health-check every stream (~10 min)
npm run data:quick  # rebuild from the last check results
npm run dev
```

## Removal requests

Torongo hosts no video. A broadcaster who wants a link removed can open an issue; it will be added to
`scripts/exclude.json` and reported upstream to iptv-org.
