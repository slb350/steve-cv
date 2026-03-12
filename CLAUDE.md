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
| `js/terminal.js` | Terminal UI — input, autocomplete, history, boot sequence, anti-inspect |

## Database Schema (8 tables)
`about`, `experience`, `achievements`, `skills`, `certifications`, `education`, `publications`, `projects`

## SQL Engine Supports
SELECT, WHERE (=, !=, <, >, LIKE, ILIKE, IN, BETWEEN, IS NULL, AND/OR), JOIN (INNER/LEFT/RIGHT/CROSS), GROUP BY with aggregates (COUNT, SUM, AVG, MIN, MAX), ORDER BY, LIMIT, OFFSET, DISTINCT, aliases (AS)

## psql Meta-Commands
`\dt`, `\d <table>`, `\x`, `\timing`, `\conninfo`, `\?`, `\q`

## Deploying
```bash
./deploy.sh
```
This script:
1. Cleans `dist/`
2. Copies HTML/CSS
3. Minifies JS with terser
4. Deploys `dist/` to Cloudflare Pages via wrangler

Requires `.env` with `CLOUDFLARE_API_TOKEN`.

## Git Remote
- **Gitea**: `ssh://git@git.localbrandonfamily.com:2222/steve/cv.git`

## Privacy
- No email or phone number exposed on the site
- Contact funneled through LinkedIn
- Right-click and view-source shortcuts disabled
- JS is minified in production
- `.env`, `.mcp.json`, `dist/`, `.wrangler/`, PDFs all gitignored

## Design Choices
- **Color scheme**: Catppuccin Mocha
- **Font**: JetBrains Mono (Google Fonts)
- **Terminal chrome**: macOS-style title bar with traffic light buttons
- **Status bar**: tmux-style with db name, read-only badge, SSL badge
- **Effects**: CRT scanlines, subtle grid background, vignette
- **Easter eggs**: DROP/INSERT/DELETE return fun messages; console has a greeting for devs who open DevTools
