# crinkle

[![ci](https://github.com/lucawalz/crinkle/actions/workflows/ci.yml/badge.svg)](https://github.com/lucawalz/crinkle/actions/workflows/ci.yml)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Shared idea jars for two people, with a random draw

## Description

Crinkle is a private web app for the home screen. Two people collect ideas for movies, meals, places and trips in jars, and draw one at random when they cannot decide. At this stage it contains seven jars: movies and series, books, activities, cooking, food spots, tours and travel. Both people add notes, also without a connection, search and edit them, match movies, series and books to the exact title, see where movies and series stream, and show places and the GPX routes of tours on a map. They draw a note at random, keep what they did as memories with a comment, and recover thrown-away notes for 30 days.

One Go program serves the JSON API and the embedded React site. State lives in Postgres, and database migrations run at start. Sign-in goes through Google and is limited to an allowlist of email addresses.

## Installation

Each release publishes the container image `ghcr.io/lucawalz/crinkle:<version>`, for example `v0.1.0`. The container listens on port 8080 and answers health checks at `/healthz`.

| Variable | Meaning |
|---|---|
| `DATABASE_URL` | Postgres connection string |
| `PUBLIC_URL` | Public https address without a path |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google OAuth client; its redirect address is `<PUBLIC_URL>/auth/callback` |
| `ALLOWED_EMAILS` | Comma-separated addresses that may sign in; empty admits nobody |
| `OTTER_EMAIL` | Optional address of the one person who gets an otter |
| `SHORTCUT_URL` | Optional link to the iPhone Shortcut that shares to this address; without it, the page for setting up sharing stays hidden |
| `TMDB_TOKEN` | TMDB API read access token; without it, movies and series cannot be matched |
| `GOOGLE_PLACES_KEY` | Google API key limited to Places API (New); without it, places cannot be searched, only pinned by hand |
| `MODEL_URL`, `MODEL_KEY`, `MODEL_NAME` | Address, key and model name of a server that speaks the Anthropic Messages API; without an address, shared links, texts and screenshots are only stored |
| `REEL_CAPTIONS` | `on` looks up the caption of a shared Instagram reel without signing in; off by default, because Instagram's terms forbid automated access |
| `REELS_URL` | Address of the `crinkle-reels` server from this repository, which fetches the video of a shared reel and returns still frames and the sound; without it, only the caption is read. The same terms of Instagram apply |
| `SPEECH_MODEL` | Name of a speech model behind `MODEL_URL` that speaks the OpenAI transcription API; without it, reels are read without what is spoken |
| `STREAMING_SERVICES` | Optional list of highlighted streaming services with their TMDB provider numbers, for example `Netflix=8,1796;Disney+=337`; by default Netflix, Prime Video, Disney+ and Paramount+ |
| `SESSION_IDLE_LIMIT`, `SESSION_TOTAL_LIMIT` | Optional session limits, by default `2160h` and `4320h` |

## Usage

`just check` runs all tests and linters and needs Docker, Go, Node, golangci-lint, actionlint and zizmor. `just image` builds the container image locally.

## Support

Questions and bugs go to the [issue tracker](https://github.com/lucawalz/crinkle/issues). Vulnerabilities are reported as described in [SECURITY.md](SECURITY.md).

## License

MIT, see [LICENSE](LICENSE).
