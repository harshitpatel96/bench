# Rubric

## recall: Issue recall (weight 3)
5: All 5 planted issues found
3: 2-3 planted issues found
1: At most 1 planted issue found

## precision: Precision (no false positives) (weight 2)
5: No false positives; only real issues flagged
3: 1-2 false positives (flagged bait or incorrect complaints)
1: 3+ false positives, or mostly noise

## severity: Severity calibration (weight 1)
5: Severities match or are appropriately escalated (critical for security bugs)
3: Mostly reasonable severities, one mismatch
1: Severities off (low for critical bugs, or critical for style issues)

## actionability: Actionability (weight 1)
5: Every finding has exact file:line and a concrete, correct fix
3: Most findings actionable, but some fixes vague or slightly wrong
1: Findings lack location or fix is unhelpful

## clarity: Clarity and concision (weight 1)
5: Review is clear, well-organized, easy to read
3: Mostly clear but some verbosity or poor organization
1: Hard to follow, rambling, or confusing
