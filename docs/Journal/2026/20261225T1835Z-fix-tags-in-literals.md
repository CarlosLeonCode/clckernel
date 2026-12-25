---
change: fix-tags-in-literals
date: 2026-12-25T18:35:53Z
---

# fix-tags-in-literals

## Context
`check_a11y`, `check_performance` and `check_seo` looked for tags with regexes on the raw source. `/<img[^>]*>/` in a
test, or `<h1>` in a JSDoc comment, blocked the commit (#12). The scanner the other JS guards use, `maskJs`, does not
know JSX: with `<p>Don't</p><img src="x" />` it takes the apostrophe for a string and hides the real tag, which would
turn the guards off without a message.

## Decision
Invariant: a tag inside a comment or a string, template or regex literal is not reported; a tag that is rendered and was
reported still is; when the scanner is unsure, the guard behaves as before.

- `maskTags` in `tools/_jscode.js` reads code, tags and JSX children as three modes that call each other. Comments become
  spaces; inside literals only the `<` does, because the accessibility rules read attribute values. Length and line
  breaks are kept.
- A `<` opens an element wherever an expression can start. An element that never closes is undone (a cast, type
  parameters); if it was JSX the scanner could not read, or a literal or bracket never ends, the source is returned as
  it is. Elements are read once per offset and there is a limit of work per character.
- `maskMarkup` does the same for `.html`, `.vue` and `.astro`: HTML comments, scripts, styles and the frontmatter.
- The three guards skip test and generated files.
- Several `<h1>` is a warning, only in page files: the guard cannot tell the branches of a condition apart.

## Alternatives
- **Use `maskJs`.** Rejected: it hides real tags on ordinary JSX text.
- **A parser package.** Rejected: the files in `tools/` use Node built-ins only.
- **Skip only comments with a regex.** Rejected: `//` in a URL in JSX text would hide the rest of the line.

## Consequences
Checked against a real parser during development: about 65,000 installed JS/TS files gave the same result, as did
generated TSX, except for a few files returned as they are. One difference is known and left: a regex literal with
type arguments that is then divided (`/a/<p>/g`), which parses but has no use. A file that does not parse may be read
wrongly in either direction. In Astro and Vue templates, strings inside expressions are not masked. `_jscode.js` joins
the tools of the frontend stacks, so the golden snapshot changed for its three frontend fixtures. `check_ui_reuse` and
`check_responsive` still read raw text.
