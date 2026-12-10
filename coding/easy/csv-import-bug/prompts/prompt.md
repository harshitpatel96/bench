We're getting bug reports about the CSV importer. Here's what users are seeing:

1. "My file has names like 'Smith, John' in quotes but the importer is splitting them into separate columns and the import fails because the row has too many fields."

2. "When I save a CSV from Excel and import it, the first column isn't found. The column header looks right when I open the file in a text editor, but the importer says it can't find 'email'."

The importer is in `csv_import/importer.py`. Please investigate and fix these issues. Add any tests you think are appropriate in `tests/`.

The fixture files in `samples/` show example files that users have had trouble with. The importer should handle these correctly.

Notes on expected behavior:
- The importer should follow standard CSV quoting rules: fields with commas must be quoted, quotes inside fields are doubled ("")
- Empty fields should be preserved as empty strings (e.g., `a,,c` has three fields, the middle one empty)
