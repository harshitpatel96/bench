"""CSV import implementation."""

from typing import Iterator

from .errors import ImportError


class CSVImporter:
    """Import records from CSV files.

    The importer reads CSV files with a header row and yields
    dictionaries mapping column names to values.
    """

    def __init__(self, filepath: str):
        self.filepath = filepath

    def parse(self) -> Iterator[dict]:
        """Parse the CSV file and yield records.

        Yields:
            Dict mapping column names to string values.

        Raises:
            ImportError: If the file cannot be parsed.
        """
        try:
            with open(self.filepath, "r", encoding="utf-8") as f:
                lines = f.readlines()
        except FileNotFoundError:
            raise ImportError(f"File not found: {self.filepath}")
        except Exception as e:
            raise ImportError(f"Failed to read file: {e}")

        if not lines:
            return

        # Parse header
        header = lines[0].strip().split(",")
        header = [h.strip() for h in header]

        # Parse data rows
        for row_num, line in enumerate(lines[1:], start=2):
            line = line.strip()
            if not line:
                continue

            fields = line.split(",")

            if len(fields) != len(header):
                raise ImportError(
                    f"Row {row_num} has {len(fields)} fields, expected {len(header)}",
                    row=row_num,
                )

            record = {}
            for i, col in enumerate(header):
                value = fields[i].strip()
                if value == '""':
                    value = ""
                elif value.startswith('"') and value.endswith('"'):
                    value = value[1:-1]
                record[col] = value

            yield record
