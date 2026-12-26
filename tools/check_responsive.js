#!/usr/bin/env node
/**
 * Responsive & Web Adaptability Guard
 * Scans changed frontend files (.tsx, .jsx, .vue, .astro, .html, .css) for:
 * 1. Hardcoded non-responsive fixed widths (e.g. w-[1200px], min-w-[1024px] without breakpoints)
 * 2. Inline fixed pixel dimensions breaking mobile layouts
 * 3. Mobile touch-target accessibility issues (clickable elements < 44px without padding)
 * 4. Restrictive viewport configurations (user-scalable=no, maximum-scale=1)
 * A match in a comment does not count, nor does a tag or an attribute in a
 * string, a template or a regex literal of a script (maskJsx, maskMarkup and
 * maskCss, _jscode.js); class names are read in literals too. Test and
 * generated files are skipped.
 *
 * Self-contained: uses only Node.js built-ins.
 *
 * @param {string} targetDir - Directory to scan (defaults to cwd)
 * @returns {{ exitCode: number, skipped: boolean, name: string, data: object }}
 */
const { changedFiles, readFile } = require('./_changes');
const { maskJsx, maskMarkup, maskCss, isTestOrGenerated } = require('./_jscode');

/**
 * The source without its comments (`code`) and also without the contents of
 * its JS literals (`masked`), same offsets and lines.
 */
function maskFile(file, source) {
  if (/\.[jt]sx$/i.test(file)) return maskJsx(source);
  if (/\.css$/i.test(file)) {
    const code = maskCss(source);
    return { code, masked: code };
  }
  const read = (text) => maskMarkup(source, {
    astro: /\.astro$/i.test(file), maskScript: (script) => maskJsx(script)[text], maskStyle: maskCss,
  });
  return { code: read('code'), masked: read('masked') };
}

const check = async function checkResponsive(targetDir) {
  const dir = targetDir || process.cwd();

  // The snapshot being verified: the index, or HEAD when nothing is staged.
  const { mode, files: changed } = changedFiles(dir, { extensions: ['.tsx', '.jsx', '.vue', '.astro', '.html', '.css'] });
  if (mode === null) {
    return { exitCode: 0, skipped: true, name: 'check_responsive', data: { violations: {}, message: 'No git diff available' } };
  }

  const files = (changed || []).filter((f) => !isTestOrGenerated(f));
  if (files.length === 0) {
    return { exitCode: 0, skipped: false, name: 'check_responsive', data: { violations: {}, message: 'No frontend files changed' } };
  }

  const violations = {};

  for (const file of files) {
    const content = readFile(dir, file, mode);
    if (content === null) continue;

    const lines = content.split('\n');
    const fileViolations = [];
    const { code, masked } = maskFile(file, content);
    let offset = 0;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const start = offset;
      offset += line.length + 1;
      // The rules match the line as it is; a match is dropped by where it starts.
      const matchIn = (text, re) => {
        for (const match of line.matchAll(re)) if (text[start + match.index] === line[match.index]) return true;
        return false;
      };

      // 1. Check for hardcoded arbitrary desktop fixed widths without responsive modifiers
      // e.g. w-[1200px], min-w-[1000px] without sm:, md:, lg:, xl:, 2xl: prefixes
      const hardcodedWidthMatch = /(?<!(?:sm|md|lg|xl|2xl):)(?:min-w|w)-\[(\d{3,4})px\]/g;
      let match;
      while ((match = hardcodedWidthMatch.exec(line)) !== null) {
        if (code[start + match.index] !== line[match.index]) continue;
        const px = parseInt(match[1], 10);
        if (px >= 640 && !line.includes('max-w-') && !line.includes('overflow-x-auto') && !line.includes('overflow-auto')) {
          fileViolations.push({
            lineNo: i + 1,
            rule: 'responsive-fixed-width',
            message: `Hardcoded fixed width "${match[0]}" may cause horizontal overflow on mobile/tablet. Use max-w-* or responsive breakpoints (e.g., md:${match[0]}).`
          });
        }
      }

      // 2. Check for inline fixed pixel styles
      if (matchIn(masked, /style\s*=\s*\{\{\s*width:\s*['"](\d{3,4})px['"]/gi)) {
        fileViolations.push({
          lineNo: i + 1,
          rule: 'inline-fixed-width',
          message: 'Hardcoded inline style width breaks mobile responsiveness. Use responsive CSS classes.'
        });
      }

      // 3. Check for restrictive user-scalable=no or maximum-scale=1 in viewport meta
      if (matchIn(masked, /name\s*=\s*['"]viewport['"]/gi) && matchIn(code, /user-scalable\s*=\s*no|maximum-scale\s*=\s*1(?:\.0)?/gi)) {
        fileViolations.push({
          lineNo: i + 1,
          rule: 'a11y-viewport-scalable',
          message: 'Viewport disables user zooming (user-scalable=no / maximum-scale=1), violating mobile accessibility guidelines.'
        });
      }

      // 4. Check for tiny touch targets on interactive buttons without padding
      if (matchIn(masked, /<button\b/gi) && matchIn(code, /(?:w-[1-4]\b|h-[1-4]\b)/g) && !/p-[2-6]|p[xy]-[2-6]|min-h-\[44px\]|min-w-\[44px\]/.test(line)) {
        fileViolations.push({
          lineNo: i + 1,
          rule: 'mobile-touch-target',
          message: 'Interactive button has small dimensions without sufficient touch padding (minimum 44x44px recommended for mobile).'
        });
      }
    }

    if (fileViolations.length > 0) {
      violations[file] = fileViolations;
    }
  }

  const totalCount = Object.values(violations).flat().length;
  return {
    exitCode: totalCount > 0 ? 1 : 0,
    skipped: false,
    name: 'check_responsive',
    data: {
      violations,
      message: totalCount > 0
        ? `${totalCount} responsive / mobile adaptability issue(s) found in ${Object.keys(violations).length} file(s)`
        : 'All responsive & web adaptability checks passed',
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
