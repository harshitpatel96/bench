#!/usr/bin/env bash
# Example workflow subject: Claude Code writes the change, Codex reviews it, and
# Claude Code fixes what the review found. The runner gives the prompt file as $1
# and runs this script in the work folder. Everything printed to stdout becomes
# the transcript.
set -euo pipefail
prompt_file="$1"
base=$(git rev-parse HEAD)
review_file=$(mktemp)
trap 'rm -f "$review_file"' EXIT

step() { printf '\n== %s ==\n' "$*"; }
claude_p() { claude -p --model sonnet --output-format text --dangerously-skip-permissions "$@"; }

step "1. Claude Code does the task"
claude_p < "$prompt_file"

step "2. Codex reviews the change"
{
  echo "Review the change in this git repo: \`git diff $base\` shows edits, and \`git status --short\` lists new files (read those directly)."
  echo "The change was made for the task below. List only real problems, each with file:line and a fix."
  echo "If there are none, say so. Do not change any files."
  echo
  cat "$prompt_file"
} | codex exec --skip-git-repo-check --sandbox read-only --ephemeral -m openai.gpt-5.4 -o "$review_file" - > /dev/null 2>&1 || true
cat "$review_file"

step "3. Claude Code answers the review"
{
  echo "A reviewer looked at your change. Fix the points that are right. For each point you skip, say why."
  echo
  cat "$review_file"
} | claude_p --continue
