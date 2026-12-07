#!/bin/bash
# The login agent's entry point: THE BLOG on PORT (4785). Node from Homebrew's node@22 when it is there.
set -euo pipefail
cd "$(dirname "$0")/.."
NODE=/opt/homebrew/opt/node@22/bin/node
[ -x "$NODE" ] || NODE=$(command -v node)
export PORT="${PORT:-4785}" HOST="${HOST:-0.0.0.0}"
exec "$NODE" server.mjs
