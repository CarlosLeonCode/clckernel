---
change: fix-tailwind-detection
date: 2026-12-25T18:11:42Z
---

# fix-tailwind-detection

## Context
The detector set `styling: 'Tailwind CSS v4'` for every frontend stack, and the Next.js and Astro adapters listed a
Tailwind v4 line among the safeguards of AGENTS.md without looking at the project. A project without Tailwind got a
rule about classes it does not have, which agents read as an instruction to use them; a project on v3 was told v4
(#11).

## Decision
Invariant: Tailwind, and its version, are stated only from what package.json declares.

- Declared means `tailwindcss` or a `@tailwindcss/*` package in `dependencies` or `devDependencies`.
  `peerDependencies` do not count: they say what a consumer needs.
- The version is the leading number of the `tailwindcss` range. `@tailwindcss/vite`, `postcss` and `cli` exist only for
  v4, so they give 4 when the range has no number. A tag, a path, a URL or a catalog name gives no version, and
  Tailwind is then named without one.
- A monorepo part uses its own package.json, else the root's, where tooling is often hoisted. Each part carries its
  `styling`; the config summarizes them, naming each part when they differ.
- Adapters receive the detected styling in `getSafeguards(styling)`; without it they assume no Tailwind.
- With v4 the line is byte-identical to the earlier one, so those projects see no change. Without Tailwind it is a
  design token protocol line that says no guard checks it, because `check_ui_reuse` only knows Tailwind classes.

## Alternatives
- **Read the installed version from `node_modules`.** Rejected: absent in a fresh clone, and the text would depend on
  the machine that ran the install.
- **Look for `tailwind.config.*` or `@import "tailwindcss"`.** Rejected: more files to read for a project that has to
  declare the package anyway.
- **Drop the line when there is no Tailwind.** Rejected: the rule about fixed values is still useful without it.

## Consequences
`clckernel update` corrects installed projects through the existing section refresh: an unedited section 2 is
rewritten, an edited one is kept and the corrected document goes to `AGENTS.md.clckernel-new`. Projects that load
Tailwind from a CDN, or in a part whose package.json and root do not declare it, are read as having none. The golden
snapshot changed for the three frontend fixtures, in the `styling` value and that line only.
