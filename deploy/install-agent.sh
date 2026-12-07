#!/bin/bash
# Install (or reinstall) the login agent ca.codemusic.daemons-blog, which keeps THE BLOG running and restarts it when it stops.
#   deploy/install-agent.sh          install and start
#   deploy/install-agent.sh remove   stop and remove
set -euo pipefail
DIR="$(cd "$(dirname "$0")/.." && pwd)"
LABEL=ca.codemusic.daemons-blog
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
if [ "${1:-}" = "remove" ]; then rm -f "$PLIST"; echo "removed $LABEL"; exit 0; fi
mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>$DIR/deploy/start.sh</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$HOME/Library/Logs/daemons-blog.log</string>
  <key>StandardErrorPath</key><string>$HOME/Library/Logs/daemons-blog.log</string>
</dict></plist>
PL
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "installed $LABEL ($DIR, port 4785)"
