/**
 * CLC Kernel — Tailwind as package.json declares it.
 * The `styling` of a frontend stack and the design token safeguard line that
 * follows it: Tailwind, and its version, are named only when declared.
 */

const fs = require('fs');
const path = require('path');

const NO_TAILWIND = 'CSS (no Tailwind detected)';

/** Packages that exist only for Tailwind v4. */
const V4_PACKAGES = ['@tailwindcss/vite', '@tailwindcss/postcss', '@tailwindcss/cli'];

/**
 * Leading version of a range (`^3.4.1`, `>=3 <5`, `workspace:^4.1.0`, an
 * `npm:` alias). A path, a URL, a tag or a catalog name gives none.
 */
const RANGE_MAJOR = /^(?:workspace:|npm:.+@)?[\s^~>=v]*(\d+)/;

/** `Tailwind CSS v4`, `Tailwind CSS` (no version known) or null for one package.json. */
function declaredTailwind(dir) {
  let pkg;
  try {
    pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf-8')) || {};
  } catch {
    return null;
  }
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const names = Object.keys(deps).filter((name) => name === 'tailwindcss' || name.startsWith('@tailwindcss/'));
  if (names.length === 0) return null;
  const range = RANGE_MAJOR.exec(String(deps.tailwindcss));
  const major = range ? range[1] : (names.some((name) => V4_PACKAGES.includes(name)) && '4');
  return major ? `Tailwind CSS v${major}` : 'Tailwind CSS';
}

/**
 * The `styling` of a frontend stack: what the first of the dirs that declares
 * Tailwind says (a monorepo part, then the root, where tooling is hoisted).
 * @param {...string} dirs - Directories holding a package.json
 * @returns {string}
 */
function detectStyling(...dirs) {
  for (const dir of dirs) {
    const found = declaredTailwind(dir);
    if (found) return found;
  }
  return NO_TAILWIND;
}

/**
 * The design token line of a frontend adapter's safeguards.
 * @param {string} [styling] - From detectStyling; anything else means no Tailwind
 * @param {string} rest - The adapter's text after "Tailwind[ vN] "
 * @returns {string}
 */
function designTokenSafeguard(styling, rest) {
  const match = /^Tailwind CSS( v\d+)?$/.exec(styling || '');
  if (!match) return "Design token protocol: use the project's design tokens, not fixed values (agent-enforced; not checked by a guard)";
  return `Tailwind${match[1] || ''} ${rest}`;
}

module.exports = { detectStyling, designTokenSafeguard };
