Root causes:
1. The importer uses `line.split(',')` which doesn't handle quoted fields with commas. Fix: use Python's csv module.
2. Excel saves CSV with UTF-8 BOM (\xef\xbb\xbf), so "email" becomes "\ufeffemail". Fix: open with encoding='utf-8-sig'.

Hidden tests cover:
- Quoted fields with commas (the reported bug)
- BOM handling (the reported bug)
- Quoted fields with embedded quotes (escaped as "") - standard CSV behavior
- Empty fields at start/middle of row (prompt states these should be preserved)
- Regular CSV without BOM still works

Rules stated in prompt:
- Standard CSV quoting rules: fields with commas must be quoted, quotes inside fields are doubled
- Empty fields should be preserved as empty strings

Common mistakes: only special-casing the sample files, using csv.reader but not handling BOM, breaking existing functionality.
