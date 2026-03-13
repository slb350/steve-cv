# stephen_brandon=# SELECT * FROM resume;

A TUI-style website that simulates a PostgreSQL terminal. Visitors query my career data with real SQL — no backend, no database, just a hand-rolled SQL engine running in the browser.

**Live at [steve-brandon.com](https://steve-brandon.com)**

![Terminal screenshot](og-image.png)

## How It Works

The page auto-runs `SELECT * FROM about;` on load so visitors immediately see content. Type `help` for clickable example queries, or write your own SQL. The engine tokenizes, parses (recursive descent), and executes queries against 8 normalized tables of resume data. Results are formatted as psql-style ASCII tables with automatic expanded display for wide output.

```sql
SELECT * FROM about;
SELECT company, title, duration FROM experience ORDER BY start_year DESC;
SELECT name, category FROM skills WHERE category = 'Infrastructure';
SELECT title, publisher FROM publications;
```

### SQL Support

- **SELECT** with column lists, `*`, aliases (`AS`)
- **WHERE** — `=`, `!=`, `<`, `>`, `LIKE`, `ILIKE`, `IN`, `BETWEEN`, `IS NULL`, `AND`/`OR`
- **JOIN** — `INNER`, `LEFT`, `RIGHT`, `CROSS`
- **GROUP BY** with aggregates — `COUNT`, `SUM`, `AVG`, `MIN`, `MAX`
- **ORDER BY**, **LIMIT**, **OFFSET**, **DISTINCT**

### psql Meta-Commands

| Command | Action |
|---------|--------|
| `\dt` | List all tables |
| `\d <table>` | Describe a table's columns |
| `\x` | Toggle expanded display (auto/on/off) |
| `\timing` | Toggle query timing |
| `\conninfo` | Show connection info |
| `\?` | List all meta-commands |
| `\q` | "Quit" |

### Database Schema

8 tables: `about`, `experience`, `achievements`, `skills`, `certifications`, `education`, `publications`, `projects`

## Stack

Zero dependencies. Vanilla HTML, CSS, and JavaScript.

| File | What it does |
|------|-------------|
| `index.html` | Page shell, OG/Twitter metadata, favicon |
| `styles.css` | Catppuccin Mocha theme, terminal chrome, responsive layout |
| `js/data.js` | Resume data as normalized PostgreSQL-style tables |
| `js/engine.js` | SQL tokenizer, recursive descent parser, query executor, psql formatter |
| `js/terminal.js` | Terminal UI — input handling, autocomplete, command history, boot sequence |

## Design

- **Theme**: [Catppuccin Mocha](https://github.com/catppuccin/catppuccin)
- **Font**: JetBrains Mono
- **Terminal chrome**: macOS-style title bar with traffic light buttons
- **Status bar**: tmux-style — database name, read-only badge, SSL badge, command hints, LinkedIn link
- **Effects**: CRT scanlines, subtle grid background, vignette
- **Expanded display**: Auto mode detects when table output would overflow and switches to vertical record format with word-wrapped, pipe-aligned continuation lines
- **Row grouping**: JOIN results with repeated leading columns are grouped — shared values shown once, varying values listed beneath
- **Auto-run on boot**: `SELECT * FROM about;` executes on page load — visitors see content immediately
- **Clickable help queries**: Example queries in `help` output are clickable — no SQL knowledge needed to explore
- **Column validation**: Nonexistent or ambiguous column references return PostgreSQL-style error messages
- **Easter eggs**: `DROP TABLE`, `INSERT`, `DELETE`, and `UPDATE` return playful messages; opening the browser console reveals a greeting

## Deploying

```bash
./deploy.sh
```

The script cleans `dist/`, copies HTML/CSS/assets, minifies JS with [terser](https://terser.org/), and deploys to Cloudflare Pages via [wrangler](https://developers.cloudflare.com/workers/wrangler/).

Requires a `.env` file:
```
CLOUDFLARE_API_TOKEN='your-token-here'
```

## Local Development

Open `index.html` in a browser. That's it.
