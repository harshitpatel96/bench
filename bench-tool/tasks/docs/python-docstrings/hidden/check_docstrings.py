#!/usr/bin/env python3
"""Check that all public functions, classes, and methods have docstrings."""

import ast
import sys


def check_docstrings(filename: str) -> list[str]:
    """Return list of undocumented public items."""
    with open(filename) as f:
        tree = ast.parse(f.read())
    
    undocumented = []
    
    for node in ast.walk(tree):
        if isinstance(node, ast.FunctionDef):
            # Check if it's a public function (not starting with _)
            if not node.name.startswith("_"):
                if not ast.get_docstring(node):
                    undocumented.append(f"function {node.name}")
        
        elif isinstance(node, ast.ClassDef):
            # Check if it's a public class
            if not node.name.startswith("_"):
                if not ast.get_docstring(node):
                    undocumented.append(f"class {node.name}")
                
                # Check public methods
                for item in node.body:
                    if isinstance(item, ast.FunctionDef):
                        if not item.name.startswith("_"):
                            if not ast.get_docstring(item):
                                undocumented.append(f"method {node.name}.{item.name}")
                        # Check __init__ as well
                        elif item.name == "__init__":
                            if not ast.get_docstring(item):
                                undocumented.append(f"method {node.name}.{item.name}")
    
    return undocumented


def main() -> int:
    if len(sys.argv) != 2:
        print(f"Usage: {sys.argv[0]} <file.py>", file=sys.stderr)
        return 1
    
    undocumented = check_docstrings(sys.argv[1])
    
    if undocumented:
        print("Missing docstrings:", file=sys.stderr)
        for item in undocumented:
            print(f"  - {item}", file=sys.stderr)
        return 1
    
    print("All public items have docstrings.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
