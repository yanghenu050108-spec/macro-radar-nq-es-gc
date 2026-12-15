#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MARKER="# macro-radar-nq-es-gc-tick"

if [ "${1:-}" = "--uninstall" ]; then
  (crontab -l 2>/dev/null || true) | grep -v "$MARKER" | crontab -
  echo "Removed Macro Radar cron job."
  exit 0
fi

NODE_BIN="$(command -v node || true)"
if [ -z "$NODE_BIN" ]; then
  echo "Error: node not found in PATH. Install Node.js >= 24 first." >&2
  exit 1
fi

NODE_MAJOR="$("$NODE_BIN" -p "process.versions.node.split('.')[0]")"
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "Error: Node.js $NODE_MAJOR is too old. Install Node.js >= 24." >&2
  exit 1
fi

mkdir -p "$PROJECT_DIR/.state"
LOG_FILE="$PROJECT_DIR/.state/scheduler.log"
CRON_LINE="*/5 * * * * cd '$PROJECT_DIR' && '$NODE_BIN' --env-file-if-exists=.env src/cli.ts tick >> '$LOG_FILE' 2>&1 $MARKER"

( (crontab -l 2>/dev/null || true) | grep -v "$MARKER"; echo "$CRON_LINE" ) | crontab -

echo "Installed 5-minute Linux cron job for Macro Radar."
echo "  ProjectDir : $PROJECT_DIR"
echo "  Node       : $NODE_BIN (v$NODE_MAJOR)"
echo "  LogFile    : $LOG_FILE"
echo "Tip: Run 'bash scripts/install-linux-cron.sh --uninstall' to remove."
