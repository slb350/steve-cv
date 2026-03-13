# stephen_brandon=# SELECT * FROM resume;

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

A TUI-style website that simulates a PostgreSQL terminal. Visitors query my career data with real SQL — no backend, no database, no dependencies. Just a hand-rolled SQL engine running in the browser.

**Live at [steve-brandon.com](https://steve-brandon.com)**

![Terminal screenshot](og-image.png)

## How It Works

The page auto-runs `SELECT * FROM about;` on load so visitors immediately see content. Type `help` for clickable example queries, or write your own SQL. The engine tokenizes, parses (recursive descent), and executes queries against 8 normalized tables of resume data. Results are formatted as psql-style ASCII tables with automatic expanded display for wide output.

```sql
SELECT * FROM about;
SELECT company, title, duration FROM experience ORDER BY start_year DESC;
SELECT name, category FROM skills WHERE category = 'databases';
SELECT title, type FROM publications;
```

## Features

### SQL Engine
- **SELECT** with column lists, `*`, aliases (`AS`)
- **WHERE** — `=`, `!=`, `<`, `>`, `<=`, `>=`, `LIKE`, `ILIKE`, `IN`, `BETWEEN`, `IS [NOT] NULL`, `AND`/`OR`/`NOT`
- **JOIN** — `INNER`, `LEFT`, `RIGHT`, `FULL`, `CROSS`, `NATURAL`
- **GROUP BY** with aggregates — `COUNT`, `SUM`, `AVG`, `MIN`, `MAX` (with `DISTINCT`)
- **ORDER BY**, **LIMIT**, **OFFSET**, **DISTINCT**
- Multi-line queries (accumulates until you type `;`)
- Column validation with PostgreSQL-style error messages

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

### Terminal UX
- Tab autocomplete with context-aware suggestions
- Command history (Up/Down arrows)
- Ctrl+C to cancel, Ctrl+L to clear
- Clickable example queries in `help` output
- Syntax highlighting on echoed input
- Auto-expanded display when output is wider than the terminal
- Row grouping for JOIN results (suppresses repeated values)

### Design
- **Theme**: [Catppuccin Mocha](https://github.com/catppuccin/catppuccin)
- **Font**: JetBrains Mono
- **Terminal chrome**: macOS-style title bar with traffic light buttons
- **Status bar**: tmux-style with database name, read-only badge, SSL badge
- **Effects**: CRT scanlines, subtle grid background, vignette
- **Responsive**: Mobile-friendly with iOS zoom prevention
- **Accessible**: Respects `prefers-reduced-motion`, print styles included

### Easter Eggs
- `DROP TABLE experience;` — try it
- `INSERT`, `DELETE`, `UPDATE`, `TRUNCATE`, `ALTER`, `CREATE`, `GRANT`, `REVOKE` — each has a unique response
- Open the browser console for a surprise

## Database Schema

8 normalized tables:

| Table | Description | Rows |
|-------|-------------|------|
| `about` | Name, title, location, summary | 1 |
| `experience` | Work history with dates and duration | 10 |
| `achievements` | Key accomplishments (FK → experience) | 41 |
| `skills` | Technical skills by category and proficiency | 48 |
| `certifications` | Professional certifications | 4 |
| `education` | Academic background | 1 |
| `publications` | Published books | 5 |
| `projects` | Open source and side projects | 4 |

## Architecture

Zero dependencies. Vanilla HTML, CSS, and JavaScript.

```
index.html      — Page structure, metadata, favicon
styles.css      — Catppuccin Mocha theme, terminal chrome, responsive layout
js/data.js      — Resume data as 8 normalized PostgreSQL-style tables
js/engine.js    — SQL tokenizer → recursive descent parser → executor → formatter
js/terminal.js  — Terminal UI: input, autocomplete, history, boot sequence
```

The SQL engine (`js/engine.js`) is the heart of the project — a ~1400-line implementation of:
1. **Tokenizer** — Converts SQL text to a typed token stream
2. **Parser** — Recursive descent parser that builds an AST
3. **Executor** — Evaluates the AST against the in-memory schema
4. **Formatter** — Renders results as psql-style ASCII tables

## Local Development

```bash
# That's it — open the file in a browser
open index.html
```

No build step, no dependencies, no package.json. Just HTML, CSS, and JS.

## Fork It — Make Your Own

Want to build your own SQL resume? Fork this repo and:

1. **Edit `js/data.js`** — Replace the resume data with your own. Follow the table structure (columns array + rows array).
2. **Update `index.html`** — Change the name in the title bar, status bar, and meta tags.
3. **Update `styles.css`** — Tweak the theme if you want (or keep Catppuccin Mocha, it's great).
4. **Deploy** — It's a static site. Drop it on any host: GitHub Pages, Netlify, Cloudflare Pages, Vercel, or just a web server.

The SQL engine and terminal UI work with any data — just define your tables and go.

## License

[MIT](LICENSE) — do whatever you want with it.
