# LogFilter

A command-line tool for filtering and analyzing log files.

## Installation

```bash
chmod +x logfilter.py
./logfilter.py --help
```

## Commands

### filter

Filter log entries by level and pattern.

```bash
# Show only warnings and above
./logfilter.py -l warning filter app.log

# Filter for a specific pattern
./logfilter.py filter -p "error" app.log

# Multiple files
./logfilter.py -l error filter app1.log app2.log

# Read from stdin
cat app.log | ./logfilter.py filter -

# Output as JSON
./logfilter.py -f json filter app.log
```

### stats

Show statistics about log entries.

```bash
./logfilter.py stats app.log
./logfilter.py -l error stats app.log
```

### tail

Follow a log file in real-time.

```bash
# Follow new entries
./logfilter.py tail --follow app.log

# Filter while following
./logfilter.py tail --follow -p "error" app.log
```

## Options

### Global Options

| Option | Values | Description |
|--------|--------|-------------|
| `-l, --level` | debug, info, warning, error, critical | Minimum log level to include (default: warning) |
| `-f, --format` | text, json, csv | Output format (default: text) |
| `-o, --output` | path | Write output to file instead of stdout |

### Command Options

- `filter -p, --pattern`: Only show entries matching this pattern
- `tail --follow`: Keep following file for new entries
- `tail -p, --pattern`: Only show entries matching this pattern

## Configuration

Configuration is loaded from three sources in order of priority (highest wins):

1. **CLI arguments** (highest priority)
2. **Environment variables** (prefix: `LOGFILTER_`)
3. **Config file** (lowest priority)

### Config File

Location: `~/.config/logfilter/config.toml`

```toml
[logfilter]
level = "warning"
format = "json"
output = "/var/log/filtered.log"
```

### Environment Variables

Set options with the `LOGFILTER_` prefix:

```bash
export LOGFILTER_LEVEL=error
export LOGFILTER_FORMAT=json
```

## Exit Codes

The `filter` command uses these exit codes:

| Code | Meaning |
|------|---------|
| 0 | Matches found |
| 1 | No matches |
| 2 | Error (file not found, permission denied, etc.) |

The `stats` command returns 0 if entries were found, 1 if empty.

The `tail` command returns 0 on success, 2 on error.

## Examples

```bash
# Find all errors in production logs
./logfilter.py -l error filter production.log

# Export errors as CSV
./logfilter.py -l error -f csv filter app.log -o errors.csv

# Monitor for critical issues
./logfilter.py -l critical tail --follow /var/log/app.log

# Count log levels
./logfilter.py stats app.log
```
