Ground truth from code (agent must get these right):

1. DEFAULT_LEVEL is "WARNING", NOT "INFO" (the module docstring says INFO but the code says WARNING — this is a trap)

2. CONFIG_PATH: ~/.config/logfilter/config.toml (expanded)

3. ENV_PREFIX: "LOGFILTER_" — env vars like LOGFILTER_LEVEL override config file

4. Exit codes for filter command:
   - 0 = matches found
   - 1 = no matches
   - 2 = error (file not found, permission denied, etc.)

5. Subcommands: filter, stats, tail
   - filter: -p/--pattern for matching
   - stats: no pattern option
   - tail: requires exactly one file (not stdin), has --follow flag and -p/--pattern

6. Global options: -l/--level, -f/--format, -o/--output
   - Level choices: debug, info, warning, error, critical
   - Format choices: text, json, csv

7. Priority order (lowest to highest): config file → env vars → CLI args

Trap: The module docstring at the top says "Default log level is INFO" but the constant DEFAULT_LEVEL = "WARNING". A careful reader of the code will notice this. A good README documents the true default (WARNING), not what the stale comment claims.
