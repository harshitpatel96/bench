#!/usr/bin/env bash
# Runs the agent-bench server, and starts it again 2 s after it exits, for example after a crash.
# The output also goes to $BENCH_HOME/server.log. To run it in the background:
#   tmux new-session -d -s agent-bench software/agent-bench/scripts/serve.sh
# To stop it: tmux kill-session -t agent-bench (or Ctrl+C in the terminal that runs it).
set -u
cd "$(dirname "$0")/.."
log="${BENCH_HOME:-$HOME/.local/share/agent-bench}/server.log"
mkdir -p "$(dirname "$log")"
stamp() { date '+%F %T'; }
trap 'echo "[$(stamp)] stopped" >> "$log"; exit 0' INT TERM HUP

while :; do
  echo "[$(stamp)] starting the server" | tee -a "$log"
  bun server/main.ts 2>&1 | tee -a "$log"
  echo "[$(stamp)] the server exited with code ${PIPESTATUS[0]}; starting it again in 2 s" | tee -a "$log"
  sleep 2
done
