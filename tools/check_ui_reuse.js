#!/usr/bin/env node
/**
 * UI Component Reuse Guard
 * Scans changed JS/TS files (.tsx, .jsx, .ts, .js) for raw <button>, <select>
 * and <input> elements in a file that imports nothing from @/components/ui/,
 * raw Tailwind color classes and inline styles.
 * The UI primitives themselves (`ui_reuse.primitives` in .clckernel.yaml,
 * default any file under components/ui/) are exempt from the raw-element
 * rules: they are where the raw <button>/<input>/<select> belong.
 * Each changed file belongs to the package of its nearest package.json: a
 * file of a package that depends on neither react nor next (a library that
 * builds an HTML string, a backend part) is not React UI and is not checked;
 * a file with no package.json above it is checked.
 * A match in a comment does not count, nor does an element or an inline style
 * in a string, a template or a regex literal (maskJsx, _jscode.js); class
 * names are read in literals too. Test and generated files are skipped.
 * Self-contained: uses only Node.js built-ins.
 *
 * @param {string} targetDir - Directory to scan (defaults to cwd)
 * @returns {{ exitCode: number, skipped: boolean, name: string, data: object }}
 */
const { changedFiles, readFile, projectConfig, globMatcher, nearestPackageDeps } = require('./_changes');
const { maskJsx, isTestOrGenerated } = require('./_jscode');

/** ui_reuse.primitives default (GUARD_SECTIONS in _config.js), for an older _config.js without it. */
const DEFAULT_PRIMITIVES = ['**/components/ui/**'];

const check = async function checkUiReuse(targetDir) {
  const dir = targetDir || process.cwd();

  // The snapshot being verified: the index, or HEAD when nothing is staged.
  const { mode, files: changed } = changedFiles(dir, { extensions: ['.tsx', '.jsx', '.ts', '.js'] });
  if (mode === null) {
    return { exitCode: 0, skipped: true, name: 'check_ui_reuse', data: { violations: {}, message: 'No git diff available' } };
  }
  let files = changed;

  // tools/ is owned by the harness: guard sources mention raw elements as
  // pattern strings, which are not rendered UI. Test files render raw
  // elements as fixtures, so they are not product UI either.
  const isTestFile = f =>
    /(^|\/)(test|tests|__tests__)\//.test(f) || /\.(test|spec)\.[jt]sx?$/.test(f);
  files = (files || []).map(f => f.trim()).filter(f => !f.startsWith('tools/') && !isTestFile(f) && !isTestOrGenerated(f));

  // Only React UI: the nearest package.json (as of the same snapshot) must
  // depend on react or next; null (no package.json at all) keeps the file.
  const pkgCache = new Map();
  const isReact = f => {
    const deps = nearestPackageDeps(dir, f, mode, pkgCache);
    return deps === null || Boolean(deps.react || deps.next);
  };
  const candidates = files.length;
  files = files.filter(isReact);
  if (files.length === 0 && candidates > 0) {
    return { exitCode: 0, skipped: true, name: 'check_ui_reuse', data: { violations: {}, message: 'No changed files in a React package — skipping' } };
  }

  if (files.length === 0) {
    return { exitCode: 0, skipped: false, name: 'check_ui_reuse', data: { violations: {}, message: 'No files changed' } };
  }

  const violations = {};
  const config = projectConfig(dir) || require('./_config.js').defaultConfig();
  // An older tools/_config.js has no ui_reuse section: its default primitives.
  const isPrimitive = globMatcher(config.ui_reuse ? config.ui_reuse.primitives : DEFAULT_PRIMITIVES);

  for (const file of files) {
    const content = readFile(dir, file, mode);
    if (content === null) continue;

    const fileViolations = [];
    // The rules match the source as it is; a match is dropped by where it starts.
    const { code, masked } = maskJsx(content);
    // `exempt` (a sticky regex) reads on from the end of a match and excuses it.
    const isRendered = (re, exempt) => {
      for (const match of content.matchAll(re)) {
        if (masked[match.index] !== content[match.index]) continue;
        if (!exempt) return true;
        exempt.lastIndex = match.index + match[0].length;
        if (!exempt.test(content)) return true;
      }
      return false;
    };

    // Check: non-component files importing from @/components/ui/ directly
    // (components within ui/ are allowed to reference each other)
    if (!file.includes('components/ui/') && /from\s+['"]@\/components\/ui\//.test(content)) {
      // This is GOOD — it means the file reuses UI primitives
      // We only flag when components are defined but NOT using the shared ui/ directory
    }

    // Check: raw HTML elements that should be replaced with UI primitives
    // <button without className referencing ui/ or a design system
    const primitive = isPrimitive(file);
    const hasRawButton = !primitive && isRendered(/<button\b/gi, /[^>]*className\s*=\s*['"][^'"]*(?:ui-|btn-|button)/iy);
    if (hasRawButton && !/from\s+['"]@\/components\/ui\//.test(content)) {
      fileViolations.push({
        lineNo: 0,
        rule: 'raw-button',
        message: 'Raw <button> without UI primitive — consider using @/components/ui/ Button',
      });
    }

    // Check: raw <select> without UI primitive
    if (!primitive && isRendered(/<select\b/gi) && !/from\s+['"]@\/components\/ui\//.test(content)) {
      fileViolations.push({
        lineNo: 0,
        rule: 'raw-select',
        message: 'Raw <select> without UI primitive — consider using @/components/ui/ Select',
      });
    }

    // Check: raw <input> without UI primitive (except type=hidden)
    if (!primitive && isRendered(/<input\b/gi, /.*type\s*=\s*['"]hidden['"]/iy) && !/from\s+['"]@\/components\/ui\//.test(content)) {
      fileViolations.push({
        lineNo: 0,
        rule: 'raw-input',
        message: 'Raw <input> without UI primitive — consider using @/components/ui/ Input',
      });
    }

    // Check: hardcoded colors that should use semantic tokens
    // Raw Tailwind color classes (bg-blue-500, text-red-600, etc.), in strings too
    const rawColorRegex = /\b(?:bg|text|border|ring|shadow|outline|from|to|via)-(?:red|blue|green|yellow|orange|purple|pink|indigo|teal|cyan|emerald|lime|amber|violet|fuchsia|rose|sky|slate|gray|zinc|neutral|stone)-\d+\b/g;
    const rawColors = [...content.matchAll(rawColorRegex)].filter(m => code[m.index] === content[m.index]).map(m => m[0]);
    if (rawColors.length > 0) {
      fileViolations.push({
        lineNo: 0,
        rule: 'raw-colors',
        message: `Raw color classes found (${rawColors.slice(0, 3).join(', ')}${rawColors.length > 3 ? '...' : ''}) — use semantic tokens (bg-primary, text-muted-foreground)`,
      });
    }

    // Check: inline styles that bypass the project's classes
    if (isRendered(/style\s*=\s*\{\s*\{/g)) {
      fileViolations.push({
        lineNo: 0,
        rule: 'inline-styles',
        message: "Inline styles detected — prefer the project's classes and design tokens for consistency",
      });
    }

    if (fileViolations.length > 0) {
      violations[file] = fileViolations;
    }
  }

  const totalCount = Object.values(violations).flat().length;
  return {
    exitCode: totalCount > 0 ? 1 : 0,
    skipped: false,
    name: 'check_ui_reuse',
    data: {
      violations,
      message: totalCount > 0
        ? `${totalCount} UI reuse issue(s) found in ${Object.keys(violations).length} file(s)`
        : 'All UI reuse checks passed',
    },
  };
};
module.exports = check;

if (require.main === module) {
  check(process.argv[2]).then(result => {
    console.log(JSON.stringify(result, null, 2));
    process.exit(result.exitCode);
  });
}
