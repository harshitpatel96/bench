#!/usr/bin/env python3
"""
LogFilter - A command-line tool for filtering and analyzing log files.

Supports multiple output formats, configurable filtering by level,
and can read configuration from a TOML file or environment variable.
"""

import argparse
import os
import sys
import tomllib
from datetime import datetime
from pathlib import Path
from typing import Iterator


# Default log level is WARNING (not INFO as stated in old docs)
DEFAULT_LEVEL = "WARNING"
CONFIG_PATH = Path("~/.config/logfilter/config.toml").expanduser()
ENV_PREFIX = "LOGFILTER_"


class LogLevel:
    """Log level constants."""
    DEBUG = 0
    INFO = 1
    WARNING = 2
    ERROR = 3
    CRITICAL = 4

    @classmethod
    def from_string(cls, name: str) -> int:
        """Convert level name to numeric value."""
        levels = {
            "debug": cls.DEBUG,
            "info": cls.INFO,
            "warning": cls.WARNING,
            "error": cls.ERROR,
            "critical": cls.CRITICAL,
        }
        return levels.get(name.lower(), cls.WARNING)


class LogEntry:
    """Represents a single log entry."""

    def __init__(self, line: str):
        self.raw = line
        self.level = self._parse_level(line)
        self.timestamp = self._parse_timestamp(line)
        self.message = self._parse_message(line)

    def _parse_level(self, line: str) -> str:
        """Extract log level from line."""
        for level in ["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"]:
            if f"[{level}]" in line or f" {level} " in line:
                return level.lower()
        return "info"

    def _parse_timestamp(self, line: str) -> datetime | None:
        """Extract timestamp from line if present."""
        # Try ISO format: 2024-01-15T10:30:00
        try:
            if len(line) >= 19:
                return datetime.fromisoformat(line[:19])
        except ValueError:
            pass
        return None

    def _parse_message(self, line: str) -> str:
        """Extract the message portion of a log line."""
        # Remove common prefixes
        for prefix in ["[DEBUG] ", "[INFO] ", "[WARNING] ", "[ERROR] ", "[CRITICAL] "]:
            if line.startswith(prefix):
                return line[len(prefix):]
        return line

    def matches(self, min_level: int, pattern: str | None) -> bool:
        """Check if entry matches filter criteria."""
        if LogLevel.from_string(self.level) < min_level:
            return False
        if pattern and pattern.lower() not in self.message.lower():
            return False
        return True


def load_config() -> dict:
    """Load configuration from TOML file if it exists."""
    config = {}
    if CONFIG_PATH.exists():
        with open(CONFIG_PATH, "rb") as f:
            data = tomllib.load(f)
            config.update(data.get("logfilter", {}))
    return config


def load_env_config() -> dict:
    """Load configuration from environment variables."""
    config = {}
    for key, value in os.environ.items():
        if key.startswith(ENV_PREFIX):
            config_key = key[len(ENV_PREFIX):].lower()
            config[config_key] = value
    return config


def get_effective_config(cli_args: argparse.Namespace) -> dict:
    """Merge CLI args, env vars, and config file."""
    config = {"level": DEFAULT_LEVEL, "format": "text", "output": None}
    
    # Config file has lowest priority
    config.update(load_config())
    
    # Environment variables override config file
    config.update(load_env_config())
    
    # CLI args have highest priority
    if cli_args.level:
        config["level"] = cli_args.level
    if cli_args.format:
        config["format"] = cli_args.format
    if cli_args.output:
        config["output"] = cli_args.output
    
    return config


def filter_logs(
    source: Iterator[str],
    min_level: int,
    pattern: str | None
) -> Iterator[LogEntry]:
    """Filter log entries by level and pattern."""
    for line in source:
        line = line.rstrip("\n\r")
        if not line:
            continue
        entry = LogEntry(line)
        if entry.matches(min_level, pattern):
            yield entry


def format_entry(entry: LogEntry, fmt: str) -> str:
    """Format a log entry for output."""
    if fmt == "json":
        ts = entry.timestamp.isoformat() if entry.timestamp else None
        return f'{{"level":"{entry.level}","timestamp":"{ts}","message":"{entry.message}"}}'
    elif fmt == "csv":
        ts = entry.timestamp.isoformat() if entry.timestamp else ""
        return f'{entry.level},{ts},"{entry.message}"'
    else:
        return entry.raw


def cmd_filter(args: argparse.Namespace) -> int:
    """Filter log entries from input file(s)."""
    config = get_effective_config(args)
    min_level = LogLevel.from_string(config["level"])
    pattern = args.pattern
    
    # Exit code 0 = matches found, 1 = no matches, 2 = error
    found_any = False
    
    output_file = None
    if config["output"]:
        try:
            output_file = open(config["output"], "w")
        except IOError as e:
            print(f"Error: Cannot open output file: {e}", file=sys.stderr)
            return 2
    
    try:
        for source in args.files:
            try:
                handle = sys.stdin if source == "-" else open(source)
            except FileNotFoundError:
                print(f"Error: File not found: {source}", file=sys.stderr)
                return 2
            except PermissionError:
                print(f"Error: Permission denied: {source}", file=sys.stderr)
                return 2
            
            with handle:
                for entry in filter_logs(handle, min_level, pattern):
                    found_any = True
                    line = format_entry(entry, config["format"])
                    if output_file:
                        print(line, file=output_file)
                    else:
                        print(line)
    finally:
        if output_file:
            output_file.close()
    
    return 0 if found_any else 1


def cmd_stats(args: argparse.Namespace) -> int:
    """Show statistics about log entries."""
    config = get_effective_config(args)
    min_level = LogLevel.from_string(config["level"])
    
    counts = {"debug": 0, "info": 0, "warning": 0, "error": 0, "critical": 0}
    total = 0
    
    for source in args.files:
        try:
            handle = sys.stdin if source == "-" else open(source)
        except (FileNotFoundError, PermissionError) as e:
            print(f"Error: {e}", file=sys.stderr)
            return 2
        
        with handle:
            for entry in filter_logs(handle, min_level, None):
                counts[entry.level] = counts.get(entry.level, 0) + 1
                total += 1
    
    print(f"Total entries: {total}")
    print("By level:")
    for level, count in sorted(counts.items(), key=lambda x: LogLevel.from_string(x[0])):
        if count > 0:
            pct = (count / total * 100) if total > 0 else 0
            print(f"  {level.upper():10} {count:6} ({pct:5.1f}%)")
    
    return 0 if total > 0 else 1


def cmd_tail(args: argparse.Namespace) -> int:
    """Follow log file in real-time (like tail -f)."""
    config = get_effective_config(args)
    min_level = LogLevel.from_string(config["level"])
    pattern = args.pattern
    
    if len(args.files) != 1 or args.files[0] == "-":
        print("Error: tail requires exactly one file path (not stdin)", file=sys.stderr)
        return 2
    
    filepath = args.files[0]
    
    try:
        with open(filepath) as f:
            # Seek to end for initial tail behavior
            if args.follow:
                f.seek(0, 2)
            
            while True:
                line = f.readline()
                if line:
                    entry = LogEntry(line.rstrip("\n\r"))
                    if entry.matches(min_level, pattern):
                        print(format_entry(entry, config["format"]))
                elif args.follow:
                    import time
                    time.sleep(0.1)
                else:
                    break
    except FileNotFoundError:
        print(f"Error: File not found: {filepath}", file=sys.stderr)
        return 2
    except KeyboardInterrupt:
        return 0
    
    return 0


def build_parser() -> argparse.ArgumentParser:
    """Build the argument parser."""
    parser = argparse.ArgumentParser(
        prog="logfilter",
        description="Filter and analyze log files"
    )
    parser.add_argument(
        "--version", action="version", version="%(prog)s 1.0.0"
    )
    
    # Global options
    parser.add_argument(
        "-l", "--level",
        choices=["debug", "info", "warning", "error", "critical"],
        help="Minimum log level to include (default: WARNING)"
    )
    parser.add_argument(
        "-f", "--format",
        choices=["text", "json", "csv"],
        help="Output format (default: text)"
    )
    parser.add_argument(
        "-o", "--output",
        help="Write output to file instead of stdout"
    )
    
    subparsers = parser.add_subparsers(dest="command", required=True)
    
    # filter command
    filter_parser = subparsers.add_parser(
        "filter", help="Filter log entries by level and pattern"
    )
    filter_parser.add_argument(
        "files", nargs="+", default=["-"],
        help="Log files to process (use - for stdin)"
    )
    filter_parser.add_argument(
        "-p", "--pattern",
        help="Only show entries matching this pattern"
    )
    filter_parser.set_defaults(func=cmd_filter)
    
    # stats command
    stats_parser = subparsers.add_parser(
        "stats", help="Show statistics about log entries"
    )
    stats_parser.add_argument(
        "files", nargs="+", default=["-"],
        help="Log files to process (use - for stdin)"
    )
    stats_parser.set_defaults(func=cmd_stats)
    
    # tail command
    tail_parser = subparsers.add_parser(
        "tail", help="Follow log file in real-time"
    )
    tail_parser.add_argument(
        "files", nargs=1,
        help="Log file to follow"
    )
    tail_parser.add_argument(
        "--follow", action="store_true",
        help="Keep following file for new entries"
    )
    tail_parser.add_argument(
        "-p", "--pattern",
        help="Only show entries matching this pattern"
    )
    tail_parser.set_defaults(func=cmd_tail)
    
    return parser


def main() -> int:
    """Main entry point."""
    parser = build_parser()
    args = parser.parse_args()
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
