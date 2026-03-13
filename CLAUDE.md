# Interactive PSQL Resume — steve-brandon.com

## What This Is
A TUI-style website that simulates a PostgreSQL terminal. Visitors query Stephen Brandon's resume data with real SQL. Zero dependencies, static site (vanilla HTML/CSS/JS).

## Live Site
- **Production**: https://steve-brandon.com
- **Cloudflare Pages**: https://cv-vxm.pages.dev (fallback)
- **Cloudflare Account ID**: f2598804eec4518ac46ddf8149d1c243
- **Pages Project Name**: cv

## Architecture

| File | Purpose |
|------|---------|
| `index.html` | Page structure, meta tags, favicon |
| `styles.css` | Catppuccin Mocha theme, terminal chrome, responsive |
| `js/data.js` | Resume data as 8 normalized PostgreSQL tables |
| `js/engine.js` | SQL tokenizer, recursive descent parser, executor, psql formatter |
| `js/terminal.js` | Terminal UI — input, autocomplete, history, boot sequence |
| `og-image.png` | 1200x630 Open Graph image for link previews |
| `deploy.sh` | Build and deploy script (minify JS, push to Cloudflare Pages) |

## Database Schema (8 tables)
`about`, `experience`, `achievements`, `skills`, `certifications`, `education`, `publications`, `projects`

## SQL Engine Supports
SELECT, WHERE (=, !=, <, >, LIKE, ILIKE, IN, BETWEEN, IS NULL, AND/OR), JOIN (INNER/LEFT/RIGHT/CROSS), GROUP BY with aggregates (COUNT, SUM, AVG, MIN, MAX), ORDER BY, LIMIT, OFFSET, DISTINCT, aliases (AS)

- **Column validation**: Nonexistent columns error with PostgreSQL-style messages instead of silently returning empty values. Ambiguous column references (e.g. `id` in a JOIN) also error.
- **ColumnError class**: Used for column validation errors, caught by executeSelect wrapper and returned as `{ type: 'error' }` results.

## psql Meta-Commands
`\dt`, `\d <table>`, `\x` (cycles auto/on/off), `\timing`, `\conninfo`, `\?`, `\q`

## Deploying
```bash
./deploy.sh
```
This script:
1. Cleans `dist/`
2. Copies HTML/CSS/assets (including og-image.png)
3. Minifies JS with terser
4. Deploys `dist/` to Cloudflare Pages via wrangler

Requires `.env` with `CLOUDFLARE_API_TOKEN`.

## Git Remote
- **Gitea**: `ssh://git@git.localbrandonfamily.com:2222/steve/cv.git`

## Privacy
- No email or phone number exposed on the site
- Contact funneled through LinkedIn (link in status bar)
- JS is minified in production
- `.env`, `.mcp.json`, `dist/`, `.wrangler/`, `.claude/`, PDFs all gitignored

## Design Choices
- **Color scheme**: Catppuccin Mocha
- **Font**: JetBrains Mono (Google Fonts)
- **Terminal chrome**: macOS-style title bar with traffic light buttons
- **Status bar**: tmux-style with db name, read-only badge, SSL badge, LinkedIn link
- **Expanded display**: Auto mode (default) — uses tabular format when it fits, expanded vertical records when output would overflow the terminal width. Long values word-wrap with pipe-aligned continuation lines.
- **Row grouping**: JOIN results with repeated leading columns are grouped — shared values shown once per group with `RECORDS X-Y` headers. A caveat note is appended.
- **Auto-run on boot**: `SELECT * FROM about;` executes automatically so visitors immediately see content
- **Clickable help queries**: All example queries in `help` output are clickable — clicking executes the query. Uses `data-query` attribute on `.query-link` spans rendered from cyan ANSI codes.
- **Mobile**: iOS zoom prevention (16px input), responsive font scaling
- **OG/Twitter metadata**: 1200x630 preview image, summary_large_image card
- **Effects**: CRT scanlines, subtle grid background, vignette
- **Easter eggs**: DROP/INSERT/DELETE return fun messages; console has a greeting for devs who open DevTools
