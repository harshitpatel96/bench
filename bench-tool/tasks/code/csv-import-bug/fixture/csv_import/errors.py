"""Errors for CSV import."""


class ImportError(Exception):
    """Raised when CSV import fails."""

    def __init__(self, message: str, row: int | None = None):
        self.row = row
        super().__init__(message)
