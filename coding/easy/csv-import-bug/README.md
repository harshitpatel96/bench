# csv-import-bug

**Area:** coding
**Level:** easy

## What it measures

Tests an agent's ability to debug and fix bugs in a small Python codebase. The bugs require understanding root causes rather than patching symptoms, and reading the prompt carefully for expected behavior.

## Why it matters

CSV parsing is a common real-world task. The bugs here — quoted fields and BOM handling — are subtle issues that appear in production code. A good fix shows understanding of the problem domain.

## Traps

1. **Patching symptom, not cause:** Adding special cases for the sample files instead of using the csv module.
2. **Missing the BOM:** Fixing quoted fields but not handling UTF-8 BOM from Excel exports.
3. **Breaking existing behavior:** The existing tests pass on the broken code; a good fix keeps them passing.
4. **Incomplete CSV handling:** The prompt mentions embedded quotes (escaped as `""`) — standard CSV behavior.

## Good result

- Uses Python's `csv` module for proper parsing.
- Opens with `encoding='utf-8-sig'` to handle BOM.
- All hidden tests pass (quoted fields, BOM, embedded quotes, empty fields).
- Adds regression tests for the reported bugs.

## Bad result

- Special-cases the sample files in `samples/` without generalizing.
- Fixes one bug but breaks the other.
- Adds tests that pass on the broken code.
- Large unnecessary refactoring.
