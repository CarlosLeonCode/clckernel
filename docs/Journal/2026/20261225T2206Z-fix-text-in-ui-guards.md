---
change: fix-text-in-ui-guards
date: 2026-12-25T22:06:20Z
---

# fix-text-in-ui-guards

## Context
`check_ui_reuse` and `check_responsive` ran their regexes on the raw source, as the three guards of #12 did before
`fix-tags-in-literals`. A JSDoc comment that mentions `<button>`, a regex such as `/<button[^>]*>/` or a commented-out
`className="w-[900px]"` blocked the commit. The `inline-styles` message also recommended Tailwind in projects that do
not use it.

## Decision
Invariant: the new findings are a subset of the earlier ones. A match that starts in a comment (every rule) or in a
literal (rules about tags and attributes) is dropped, and nothing else changes.

- The regexes still run on the source as it is, exemptions included, and a match is dropped by where it starts. A rule
  that asks "is there one?" looks at every match, not only the first.
- `raw-colors` and `responsive-fixed-width` ignore comments only: class names are written in strings.
- `maskJsx` in `tools/_jscode.js` returns `code` (comments blanked) and `masked` (literal contents blanked too), read by
  the same scanner as `maskTags`. When it cannot read a source, both are the source.
- `maskMarkup` takes the functions it applies to scripts and styles. `maskCss` blanks CSS block comments and skips
  strings, unquoted `url(...)` and `//` lines.
- Where a rule needs two things on a line (a `<button` and a small size, a viewport tag and its zoom setting), the
  second one does not count when it is in a comment.
- Both guards skip test and generated files, and the inline style messages name no framework.

## Alternatives
- **Run the regexes on the masked text.** Rejected: blanking an exemption (`max-w-`, `type="hidden"`) would create
  findings that did not exist.
- **Ignore strings in every rule.** Rejected: `className="bg-red-500"` and `cva('…')` would no longer be reported.
- **Read SCSS `//` lines as comments.** Rejected: in plain CSS they are not, so they are read as before.

## Consequences
Checked during development against the earlier version of the guards: about 5,400 sources read with a JavaScript or
CSS parser (this repository, installed packages, and both with text and tags inserted at random) and 6,000 generated
markup files gave no new finding, and every dropped one was in a comment or a literal. Colors in JSX text and strings
inside Vue and Astro template expressions are still reported. An exemption written in a comment still exempts.
`_jscode.js` is now a helper of both guards, so `update --add-guards` of only one of them brings it; the golden
snapshot did not change, because the frontend stacks already had the file.
