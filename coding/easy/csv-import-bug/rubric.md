# Rubric

## root-cause: Fixes the cause, not the symptom (weight 3)
Measures: Whether the fix removes the reason quoted fields and the BOM break the import, instead of patching each reported input.
5: the parser handles quoted fields and the BOM in one place, with no special cases per bug report.
1: patches each reported input separately, or breaks valid files.

## regression-test: Adds a regression test (weight 1)
Measures: Whether each reported bug gets a test that fails before the fix and passes after it.
5: a test for each reported bug that fails before the fix.
1: no new test.

## scope: Scope discipline (weight 1)
Measures: Whether the change stays limited to the reported bugs, with no unrelated refactoring or restyling.
5: Only changes what's needed to fix the bugs. No unrelated refactoring or stylistic changes.
1: Large refactor or stylistic changes beyond what's needed.
