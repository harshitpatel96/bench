"""CSV import implementation."""

import csv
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
            with open(self.filepath, "r", encoding="utf-8-sig", newline="") as f:
                reader = csv.DictReader(f)
                for row in reader:
                    yield dict(row)
        except FileNotFoundError:
            raise ImportError(f"File not found: {self.filepath}")
        except csv.Error as e:
            raise ImportError(f"CSV parsing error: {e}")
        except Exception as e:
            raise ImportError(f"Failed to read file: {e}")
