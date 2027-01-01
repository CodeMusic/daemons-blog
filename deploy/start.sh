#!/bin/bash
# The login agent's entry point: THE BLOG on PORT (4785). Node from Homebrew's node@22 when it is there.
set -euo pipefail
cd "$(dirname "$0")/.."
NODE=/opt/homebrew/opt/node@22/bin/node
[ -x "$NODE" ] || NODE=$(command -v node)
# The home machines' key, for covers and drafts. SYNESTHESIA, which readers see, stays off until BLOG_SYN=1.
export BLOG_KEY_FILE="${BLOG_KEY_FILE:-$HOME/.litellm.env}" BLOG_SYN="${BLOG_SYN:-0}"
export PORT="${PORT:-4785}" HOST="${HOST:-0.0.0.0}"
exec "$NODE" server.mjs
