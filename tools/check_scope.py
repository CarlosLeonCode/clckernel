#!/usr/bin/env python3
"""
Scope Guard — SDD Scope Validation
Validates that changed files match the declared SDD scope by comparing
git diff output against the SDD affected files list.
Self-contained: uses only Python stdlib (pathlib, subprocess, json).
"""
from __future__ import annotations

import json
import os
import pathlib
import re
import sys

# Sibling helper shipped next to the guards; works both as a script and when
# loaded by audit.py through importlib.
_TOOLS_DIR = os.path.dirname(os.path.abspath(__file__))
if _TOOLS_DIR not in sys.path:
    sys.path.insert(0, _TOOLS_DIR)
import _changes  # noqa: E402


# A path with an extension, optionally starting with a dot
# (src/a.js, .clckernel.yaml, .github/workflows/ci.yml).
_PATH = r"\.?[A-Za-z_][\w./-]+\.\w+"
# A dot-path without extension (.gitignore, .githooks/pre-commit): only
# recognised in backticks, so prose such as "- .NET support" stays prose.
_DOT_PATH = r"\.[A-Za-z_][\w./-]*"
_BULLET_TICKED = re.compile(rf"\s*[-*]\s+`({_PATH}|{_DOT_PATH})`")
_BULLET_BARE = re.compile(rf"\s*[-*]\s+({_PATH})(?=[.:,;)]?(?:\s|$))")
_CELL_TICKED = re.compile(rf"`({_PATH}|{_DOT_PATH})`")
_CELL_BARE = re.compile(_PATH)


def _declared_in_line(line: str) -> list[str]:
    """Paths one SDD line declares: the first token of a bullet, or every
    table cell whose whole content is a path. Sentences declare nothing."""
    m = _BULLET_TICKED.match(line) or _BULLET_BARE.match(line)
    if m:
        return [m.group(1)]
    if not line.lstrip().startswith("|"):
        return []
    found = []
    for cell in line.strip().strip("|").split("|"):
        cell = cell.strip()
        m = _CELL_TICKED.fullmatch(cell) or _CELL_BARE.fullmatch(cell)
        if m:
            found.append(m.group(1) if m.groups() else m.group(0))
    return found


# The SDD's contract section: when any markdown file of the SDD has it, only
# the paths listed there declare scope. It ends at the next level 1-2 heading.
_ALLOWED_HEADING = re.compile(r"^##\s+Allowed files\s*$", re.IGNORECASE)
_SECTION_END = re.compile(r"^#{1,2}\s")


def _allowed_section_lines(content: str) -> list[str] | None:
    """Lines of the `## Allowed files` section, or None without one."""
    lines = None
    inside = False
    for line in content.splitlines():
        if _ALLOWED_HEADING.match(line):
            lines = [] if lines is None else lines
            inside = True
            continue
        if inside:
            if _SECTION_END.match(line):
                inside = False
                continue
            lines.append(line)
    return lines


def _find_sdd_declared_files(target_dir: str) -> list[str] | None:
    """
    Find declared affected files from the active SDD directory: every path in
    a bullet or table cell of its markdown files, or, when any of them has an
    `## Allowed files` section, only the paths listed in that section.
    Returns None if no SDD context found.
    """
    root = pathlib.Path(target_dir)
    sdds_dir = root / "sdds"
    if not sdds_dir.is_dir():
        return None

    # Find active SDD dir (most recently modified)
    candidates = sorted(
        [d for d in sdds_dir.iterdir() if d.is_dir()],
        key=lambda d: d.stat().st_mtime,
        reverse=True,
    )
    if not candidates:
        return None

    sdd_dir = candidates[0]

    # Try to extract file list from SDD markdown files
    declared: list[str] = []
    allowed: list[str] | None = None
    for md_file in sorted(sdd_dir.glob("*.md")):
        try:
            content = md_file.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue

        # Look for file references in common SDD patterns
        # Pattern: `- path/to/file` or `| path/to/file |`
        for line in content.splitlines():
            declared.extend(_declared_in_line(line))

        section = _allowed_section_lines(content)
        if section is not None:
            allowed = allowed or []
            for line in section:
                allowed.extend(_declared_in_line(line))

    if allowed is not None:
        declared = allowed

    # Deduplicate while preserving order
    seen: set[str] = set()
    unique: list[str] = []
    for f in declared:
        if f not in seen:
            seen.add(f)
            unique.append(f)

    return unique if unique else None


def check(target_dir: str | None = None) -> dict:
    """
    Validate that changed files match declared SDD scope.

    Returns:
        dict with keys: exit_code, skipped, name, data
        data.authorized, data.warnings, data.unrelated — lists of file paths
    """
    dir_path = target_dir or os.getcwd()

    # The snapshot being verified: the index, or HEAD when nothing is staged.
    changes = _changes.changed_files(dir_path)
    changed = changes["files"]
    if changes["mode"] is None:
        return {
            "exit_code": 0, "skipped": True, "name": "check_scope",
            "data": {
                "authorized": [], "warnings": [], "unrelated": [],
                "message": "No git diff available",
            },
        }

    if not changed:
        return {
            "exit_code": 0, "skipped": False, "name": "check_scope",
            "data": {
                "authorized": [], "warnings": [], "unrelated": [],
                "message": "No changed files",
            },
        }

    declared = _find_sdd_declared_files(dir_path)
    if declared is None:
        # No SDD context — all files are "unrelated" but it's not an error
        return {
            "exit_code": 0, "skipped": False, "name": "check_scope",
            "data": {
                "authorized": [], "warnings": [], "unrelated": changed,
                "message": "No SDD context found — all changed files are undeclared",
            },
        }

    authorized: list[str] = []
    warnings: list[str] = []
    unrelated: list[str] = []

    for f in changed:
        if f in declared:
            authorized.append(f)
        else:
            # Check if it's in the same directory as a declared file (warn)
            declared_dirs = {str(pathlib.Path(d).parent) for d in declared}
            if str(pathlib.Path(f).parent) in declared_dirs:
                warnings.append(f)
            else:
                unrelated.append(f)

    total = len(changed)
    if unrelated:
        msg = (
            f"{len(unrelated)} file(s) not in declared SDD scope "
            f"({len(authorized)} authorized, {len(warnings)} related warnings)"
        )
        exit_code = 1
    elif warnings:
        msg = (
            f"All files related to declared scope "
            f"({len(authorized)} authorized, {len(warnings)} related warnings)"
        )
        exit_code = 0
    else:
        msg = f"All {total} changed file(s) are within declared SDD scope"
        exit_code = 0

    return {
        "exit_code": exit_code,
        "skipped": False,
        "name": "check_scope",
        "data": {
            "authorized": authorized,
            "warnings": warnings,
            "unrelated": unrelated,
            "message": msg,
        },
    }


if __name__ == "__main__":
    result = check(sys.argv[1] if len(sys.argv) > 1 else None)
    print(json.dumps(result, indent=2))
    sys.exit(result["exit_code"])
