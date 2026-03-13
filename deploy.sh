#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
DIST_DIR="$SCRIPT_DIR/dist"
ACCOUNT_ID="f2598804eec4518ac46ddf8149d1c243"

# Load API token
if [[ -f "$SCRIPT_DIR/.env" ]]; then
  CLOUDFLARE_API_TOKEN=$(grep CLOUDFLARE_API_TOKEN "$SCRIPT_DIR/.env" | cut -d"'" -f2)
  export CLOUDFLARE_API_TOKEN
else
  echo "ERROR: .env file not found"
  exit 1
fi

export CLOUDFLARE_ACCOUNT_ID="$ACCOUNT_ID"

echo "==> Cleaning dist/"
rm -rf "$DIST_DIR"
mkdir -p "$DIST_DIR/js"

echo "==> Copying HTML, CSS & assets"
cp "$SCRIPT_DIR/index.html" "$DIST_DIR/"
cp "$SCRIPT_DIR/styles.css" "$DIST_DIR/"
cp "$SCRIPT_DIR/og-image.png" "$DIST_DIR/"
cp "$SCRIPT_DIR/avatar.png" "$DIST_DIR/"

echo "==> Minifying JS"
npx --yes terser "$SCRIPT_DIR/js/data.js"     --compress --mangle --output "$DIST_DIR/js/data.js"
npx --yes terser "$SCRIPT_DIR/js/engine.js"   --compress --mangle --output "$DIST_DIR/js/engine.js"
npx --yes terser "$SCRIPT_DIR/js/terminal.js" --compress --mangle --output "$DIST_DIR/js/terminal.js"

echo "==> Deploying to Cloudflare Pages"
npx wrangler pages deploy "$DIST_DIR" --project-name cv --branch main --commit-dirty=true

echo "==> Done! Live at https://steve-brandon.com"
