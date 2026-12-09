# Torongo

Live TV from around the world, in the browser. Torongo (তরঙ্গ, "wave") lists thousands of free, official
live channels — Bollywood, Hollywood and Bangladesh first — and plays them straight from each broadcaster.

**Live:** https://torongo.pages.dev/

**Old address:** https://nizamchy.github.io/torongo/ (GitHub Pages). It still works and sends you to the live address above.

## What it does

- **Live channels** from about 170 countries, most popular first
- **Bangla news, live:** Bangladesh and West Bengal news channels from their official YouTube streams
- **TV guide:** what's on now and next, for channels that publish a schedule
- **World map:** pick a country to see its channels
- **Favorites and recently watched**, saved in the browser (no account)
- **Mini player**, hover preview, picture-in-picture, installable as an app

## How it stays light

Video never passes through this site. The page is static HTML plus JSON files; the browser plays each
channel's HLS stream directly from the broadcaster, or YouTube's own player for YouTube channels.
A first visit loads only a small summary file. The full channel list, the map and the guide load when
someone needs them. Hosting costs nothing and scales with no servers.

## Channel data

`scripts/build-data.mjs` pulls the open [iptv-org](https://github.com/iptv-org/iptv) database and keeps only
streams a browser on an https page can play:

- https only, no streams that need custom headers
- no paid or subscription networks (`scripts/exclude.json`), no NSFW, no closed channels
- every playlist is fetched once a day: it must load, be HLS, stay on https and allow cross-origin playback

It also adds:

- official YouTube live channels listed in `scripts/youtube.json`, kept only while they are live
- a popularity score from Wikidata (how many Wikipedia languages cover the channel), used for ordering
- a TV guide from the free XMLTV files at [epgshare01](https://epgshare01.online), split into small files
- world map shapes from [world-atlas](https://github.com/topojson/world-atlas), projected at build time

GitHub Actions re-checks every stream daily and redeploys to Cloudflare Pages (the main address) and GitHub Pages (which redirects there).

## Movies and series

`/movies/` is a discovery page, not a player. Nothing is hosted or pirated:

- **Catalogue** (trending, popular, classics, genres, Bangla / Hindi / Korean rows, trailers, where to stream in Bangladesh, India, the US and the UK) comes from [TMDB](https://www.themoviedb.org) and JustWatch, fetched at build time into small static files. The token never reaches the browser.
- **Full movies and dramas on YouTube** come from official channels (Laser Vision, RTV, Rajshri, Shemaroo, Goldmines and others) listed in `scripts/youtube-movies.json`. On the 1st and 15th of every month a GitHub Action (`.github/workflows/curate.yml`) reads their newest uploads through the YouTube Data API into `scripts/youtube-videos.json`, commits it and redeploys, so new films lead each row and appear in a **New on YouTube** row for 14 days. It needs the repository secret `YT_API_KEY`; locally, `YT_API_KEY=... npm run curate:youtube` does the same. The daily build keeps only the videos YouTube still lets other sites embed.
- **Browse by genre and year**, a **My list** saved in the browser, and where-to-watch for India, Bangladesh, the US and the UK (TMDB has no streaming data for Bangladesh, so India is the default).
- If TMDB is down on build day, the site keeps the last complete data instead of going empty.

`npm run movies` builds it. Set `TMDB_TOKEN` (a free TMDB read access token) in the environment, a local `.env`, or as a GitHub Actions secret. Without it only the YouTube full movies are listed.

## Keyboard

| Key | Action |
| --- | --- |
| ↑ / ↓ | previous / next channel |
| 0–9 | type a channel number to jump to it |
| M | mute / unmute |
| F | full screen |
| P | picture-in-picture |

## Develop

```bash
npm install
npm run data        # fetch + health-check every stream (~10 min)
npm run data:quick  # rebuild from the last check results
npm run movies      # movies and series (needs TMDB_TOKEN for the full catalogue)
npm run dev
```

## Credit

Designed and built by [Nizam Chowdhury](https://nizam-chy.web.app).

## Removal requests

Torongo hosts no video. A broadcaster who wants a link removed can open an issue; it will be added to
`scripts/exclude.json` and reported upstream to iptv-org.
