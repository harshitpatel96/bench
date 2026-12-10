#!/usr/bin/env python3
"""Strip docstrings from Python code for comparison."""

import ast
import sys


def strip_docstrings(source: str) -> str:
    """Return source code with all docstrings removed."""
    tree = ast.parse(source)
    
    # Find all docstring nodes and mark them for removal
    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Module)):
            # Check if first statement is a docstring
            if node.body and isinstance(node.body[0], ast.Expr):
                if isinstance(node.body[0].value, ast.Constant) and isinstance(node.body[0].value.value, str):
                    # Mark for removal
                    node.body[0].value = None
    
    # Reconstruct by unparsing (Python 3.9+)
    # But we need to handle the removal properly
    # Use a simpler approach: modify the AST and unparse
    
    class DocstringRemover(ast.NodeTransformer):
        def visit_Expr(self, node):
            if isinstance(node.value, ast.Constant) and isinstance(node.value.value, str):
                # This is likely a docstring, remove it
                return None
            return node
    
    # Can't easily use NodeTransformer on expressions within bodies
    # Use a direct approach
    
    lines = source.splitlines(keepends=True)
    
    # Parse again to get exact positions
    tree = ast.parse(source)
    
    # Collect ranges to remove
    ranges_to_remove = []
    
    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Module)):
            if node.body and isinstance(node.body[0], ast.Expr):
                expr = node.body[0]
                if isinstance(expr.value, ast.Constant) and isinstance(expr.value.value, str):
                    # Found a docstring - get its line range
                    start_line = expr.lineno - 1  # 0-indexed
                    end_line = expr.end_lineno  # 1-indexed, so use as-is for slicing
                    ranges_to_remove.append((start_line, end_line))
    
    # Sort ranges by start line, descending
    ranges_to_remove.sort(key=lambda x: x[0], reverse=True)
    
    # Remove ranges from end to start
    for start, end in ranges_to_remove:
        del lines[start:end]
    
    return "".join(lines)


def main() -> int:
    filename = sys.argv[1] if len(sys.argv) > 1 else "-"
    
    # Read from stdin if file is "-" or no arg provided
    if filename == "-":
        source = sys.stdin.read()
    else:
        with open(filename) as f:
            source = f.read()
    
    result = strip_docstrings(source)
    print(result, end="")
    return 0


if __name__ == "__main__":
    sys.exit(main())
