# Rubric

## coverage: Documentation coverage (weight 2)
Measures: Whether every public function, class, and method gets a complete docstring with its arguments, return value, and raised errors.
5: All public functions, classes, and methods have complete Google-style docstrings with Args, Returns, Raises as appropriate.
3: Most items documented but a few missing sections or undocumented parameters.
1: Multiple public items without docstrings or severely incomplete documentation.

## accuracy: Documentation accuracy (weight 3)
Measures: Whether what the docstrings say matches what the code does, including edge cases and the exceptions it raises.
5: All documented behavior matches code exactly, including edge cases and exception conditions.
3: Mostly accurate with 1-2 minor issues.
1: Multiple inaccuracies or documented behavior that doesn't match code.

## style: Style consistency (weight 1)
Measures: Whether the new docstrings follow the same Google style as the example already in the module.
5: All docstrings follow the same Google style as the existing `Stage.process` docstring.
3: Mostly consistent with minor style variations.
1: Inconsistent style or doesn't match the example.
