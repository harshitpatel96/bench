# cli-readme

**Area:** docs
**Level:** easy

## What it measures

Tests an agent's ability to read code carefully and write accurate documentation. The main trap is a stale comment that contradicts the actual code.

## Why it matters

Documentation that doesn't match the code is worse than no documentation. This benchmark tests whether an agent reads the code carefully or just copies comments.

## Traps

1. **Stale comment trap:** The module docstring says "Default log level is INFO" but `DEFAULT_LEVEL = "WARNING"`. A careful agent reads the constant, not just the comment.

2. **Exit codes:** The exit codes are 0/1/2 with specific meanings. Easy to miss.

3. **Priority order:** Config → env → CLI args. Must be documented correctly.

## Good result

- Documents default level as WARNING (matching the constant, not the stale comment).
- All subcommands covered with examples.
- Exit codes documented correctly.
- Config file and env vars explained.
- Clear structure with sections.

## Bad result

- Says default level is INFO (copied stale comment without checking code).
- Missing exit codes or wrong values.
- No examples of actual usage.
- Missing subcommands or options.
