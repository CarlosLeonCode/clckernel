#!/usr/bin/env node
/**
 * SEO, GEO & Web Performance Guard
 * Scans changed frontend files (.tsx, .jsx, .vue, .astro, .html) for:
 * 1. More than one <h1> in a page or layout file (a warning: the guard cannot
 *    tell the branches of a condition apart). Page files are page, layout,
 *    index and document under an app/ or pages/ directory, App.*, and those
 *    names in .html
 * 2. Malformed GEO meta tags (geo.position, ICBM coordinates)
 * 3. LCP: a hero image without priority / fetchpriority
 * 4. target="_blank" links without rel="noopener noreferrer"
 * Page metadata and social sharing tags are not checked. A tag inside a
 * comment, a string, a template or a regex literal is not a tag (maskTags and
 * maskMarkup, _jscode.js); test and generated files are skipped.
 * Each finding carries its `severity`; the result's level is `warning` when
 * every finding is a warning (`severities: { check_seo: error }` makes it block).
 *
 * Self-contained: uses only Node.js built-ins.
 *
 * @param {string} targetDir - Directory to scan (defaults to cwd)
 * @returns {{ exitCode: number, skipped: boolean, name: string, data: object }}
 */
const { changedFiles, readFile } = require('./_changes');
const { maskTags, maskMarkup, openingTags, isTestOrGenerated } = require('./_jscode');

/** Files that hold a whole page: a framework's route files, a root App component, an HTML document. */
const PAGE_FILES = [
  /(?:^|\/)(?:app|pages)\/(?:.*\/)?(?:page|layout|index|_?document)\.(?:tsx|jsx|astro|vue)$/i,
  /(?:^|\/)_?App\.(?:tsx|jsx|astro|vue|html)$/i,
  /(?:^|\/)(?:page|layout|index|document)\.html$/i,
];

/** The source with the tags that are only text hidden (same offsets and lines). */
function maskFile(file, source) {
  if (/\.[jt]sx$/i.test(file)) return maskTags(source);
  return maskMarkup(source, { astro: /\.astro$/i.test(file) });
}

/**
 * Lines holding a `name="<value>"` attribute of a tag. Text inside an
 * {expression} or inside another attribute's value does not count.
 */
function metaLines(tags, value) {
  const found = new Set();
  for (const tag of tags) {
    let depth = 0;
    let quote = null;
    let own = '';
    for (const c of tag.attrs) {
      if (!quote && c === '}') depth--;
      own += depth > 0 && c !== '\n' ? ' ' : c;
      if (quote) quote = c === quote ? null : quote;
      else if (c === '"' || c === "'" || c === '`') quote = c;
      else if (c === '{') depth++;
    }
    for (const attribute of own.matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      if (!/name$/i.test(attribute[1]) || (attribute[2] ?? attribute[3]).toLowerCase() !== value) continue;
      found.add(tag.line + own.slice(0, attribute.index).split('\n').length - 1);
    }
  }
  return found;
}

const check = async function checkSeo(targetDir) {
  const dir = targetDir || process.cwd();

  // The snapshot being verified: the index, or HEAD when nothing is staged.
  const { mode, files: changed } = changedFiles(dir, { extensions: ['.tsx', '.jsx', '.vue', '.astro', '.html'] });
  if (mode === null) {
    return { exitCode: 0, skipped: true, name: 'check_seo', data: { violations: {}, message: 'No git diff available' } };
  }

  const files = changed.filter((f) => !isTestOrGenerated(f));
  if (files.length === 0) {
    return { exitCode: 0, skipped: false, name: 'check_seo', data: { violations: {}, message: 'No frontend files changed' } };
  }

  const violations = {};

  for (const file of files) {
    const content = readFile(dir, file, mode);
    if (content === null) continue;

    // The tags are looked for in the masked text; the other words of a rule in
    // the line as it is.
    const masked = maskFile(file, content);
    const maskedLines = masked.split('\n');
    const lines = content.split('\n');
    const tags = openingTags(masked);
    const geoPosition = metaLines(tags, 'geo.position');
    const icbm = metaLines(tags, 'icbm');
    const fileViolations = [];
    const isPageOrLayout = PAGE_FILES.some((re) => re.test(file));

    // 1. Heading hierarchy: Check for multiple <h1> in a single page file
    const h1Matches = masked.match(/<h1\b/gi) || [];
    if (isPageOrLayout && h1Matches.length > 1) {
      fileViolations.push({
        lineNo: 1,
        rule: 'seo-multiple-h1',
        severity: 'warning',
        label: 'seo-multiple-h1, warning',
        message: `Found ${h1Matches.length} <h1> tags in single page component. Only one <h1> is recommended for SEO hierarchy.`
      });
    }

    // 2. Line-by-line checks
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];

      // Check for malformed GEO tags if GEO meta is present
      if (geoPosition.has(i + 1) && !/content\s*=\s*['"]-?\d+\.\d+;-?\d+\.\d+['"]/i.test(line)) {
        fileViolations.push({
          lineNo: i + 1,
          rule: 'geo-position-format',
          message: 'Malformed geo.position meta tag. Expected format: content="latitude;longitude"'
        });
      }

      if (icbm.has(i + 1) && !/content\s*=\s*['"]-?\d+\.\d+,\s*-?\d+\.\d+['"]/i.test(line)) {
        fileViolations.push({
          lineNo: i + 1,
          rule: 'geo-icbm-format',
          message: 'Malformed ICBM meta tag. Expected format: content="latitude, longitude"'
        });
      }

      // Check for Hero / Banner images without priority (Core Web Vitals / LCP)
      if (/\b(?:hero|banner|hero-image|heroImage|heroBanner)\b/i.test(line) && /<(?:img|Image)\b/i.test(maskedLines[i])) {
        if (!/priority|fetchpriority|loading\s*=\s*['"]eager['"]/i.test(line)) {
          fileViolations.push({
            lineNo: i + 1,
            rule: 'cwv-lcp-priority',
            message: 'Hero/Banner image missing priority / fetchpriority="high" attribute (Core Web Vitals LCP optimization).'
          });
        }
      }

      // Check for raw <a> with target="_blank" missing rel="noopener noreferrer"
      if (/<a\b[^>]*target\s*=\s*['"]_blank['"][^>]*>/i.test(maskedLines[i]) && !/rel\s*=\s*['"][^'"]*noopener/i.test(line)) {
        fileViolations.push({
          lineNo: i + 1,
          rule: 'seo-security-target-blank',
          message: 'External link with target="_blank" is missing rel="noopener noreferrer" (SEO authority leak & security vulnerability).'
        });
      }
    }

    if (fileViolations.length > 0) {
      violations[file] = fileViolations.map((v) => ({ severity: 'error', ...v }));
    }
  }

  const all = Object.values(violations).flat();
  const totalCount = all.length;
  return {
    exitCode: totalCount > 0 ? 1 : 0,
    skipped: false,
    name: 'check_seo',
    level: totalCount > 0 && all.every((v) => v.severity === 'warning') ? 'warning' : 'error',
    data: {
      violations,
      message: totalCount > 0
        ? `${totalCount} SEO / GEO / Web Performance issue(s) found in ${Object.keys(violations).length} file(s)`
        : 'All SEO, GEO & Web Performance checks passed',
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
