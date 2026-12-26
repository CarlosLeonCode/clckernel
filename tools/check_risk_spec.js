#!/usr/bin/env node
/**
 * Risk Spec Guard
 * Every staged file classified as high risk must be named by a local spec.
 * Classification is path-based (no content heuristics). Default rule groups:
 *   - CI: .github/workflows/**, .gitlab-ci.yml, .circleci/**, Jenkinsfile,
 *     azure-pipelines.yml, bitbucket-pipelines.yml
 *   - migration: **\/migrations/**, **\/alembic/versions/**, db/migrate/**,
 *     database/migrations/**, prisma/migrations/**
 *   - auth/payment: a directory name or file stem (the name before its first
 *     dot), case-insensitive, equal to auth, authentication, oauth, login,
 *     session, sessions, password, passwords, payment, payments, billing or
 *     checkout (src/auth/token.js and src/session.ts match, src/authority.js
 *     does not)
 *   - secrets file: .env, .env.*
 *   - harness: the project config (.clckernel.yaml or an older supported
 *     name), .githooks/**, tools/guards/** (files the harness registry
 *     lists count too)
 * A high-risk file is covered when a spec file names its path (relative to
 * the project), or a folder prefix of it ending in / that is high risk itself
 * (db/migrate/ covers db/migrate/001_init.rb; src/ does not cover
 * src/auth/token.js), as a whole path: db/migrate/ inside
 * app/db/migrate/ does not count. Spec files are sdds/*\/01-spec.md and
 * sdds/*\/spec.md, read from the working tree (sdds/ is gitignored). A spec
 * counts only when it was changed at or after the last commit (its file time
 * against the HEAD commit time), so an old spec does not cover later changes;
 * the message names such a spec so it can be updated.
 * Each uncovered file is reported with its rule group and the spec to
 * create; file contents are never printed.
 *
 * Enforced only on a staged commit: in last-commit mode (an audit after the
 * commit, CI) and outside git the guard is skipped and says why, since the
 * specs are local.
 *
 * The project config (.clckernel.yaml) can change the defaults:
 *   risk.paths   globs of the high-risk files, replacing the classification above
 *   risk.ignore  globs never classified as high risk
 *   risk.specs   globs of the spec files, replacing the two defaults
 *
 * Limits: it checks that a spec exists and names the file, not that the spec
 * is good or that a human approved it; the freshness check reads file times,
 * which touching a file changes; high-risk code outside the listed
 * paths is not classified (risk.paths adds the project's own); it runs at
 * commit time only.
 * Self-contained: uses only Node.js built-ins (and the sibling _config.js
 * when the project has a config file).
 *
 * @param {string} targetDir - Project root (defaults to cwd)
 * @returns {{ exitCode: number, skipped: boolean, name: string, data: object }}
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { changedFiles, projectConfig, globMatcher } = require('./_changes');

const NAME = 'check_risk_spec';
const DEFAULT_SPECS = ['sdds/*/01-spec.md', 'sdds/*/spec.md'];
const DEFAULT_SPEC_HINT = 'sdds/<change>/01-spec.md';
/** Every name the project config may have (the lookup order of _config.js). */
const CONFIG_NAMES = ['.clckernel.yaml', '.clckernel.yml', '.clc-forge.yaml', '.clc-forge.yml'];
const RISK_SEGMENTS = new Set([
  'auth', 'authentication', 'oauth', 'login', 'session', 'sessions',
  'password', 'passwords', 'payment', 'payments', 'billing', 'checkout',
]);
/** Folders never walked while looking for spec files. */
const SKIP_DIRS = new Set(['.git', 'node_modules']);
/** Characters a path token is made of: a name is covered only as a whole token. */
const PATH_CHARS = 'A-Za-z0-9_.~@+\\/-';

/** True when a directory name or the file stem (before its first dot) is an auth/payment word. */
function hasRiskSegment(rel) {
  const parts = rel.toLowerCase().split('/');
  const base = parts.pop();
  const stem = base.replace(/^\.+/, '').split('.')[0];
  return parts.some((segment) => RISK_SEGMENTS.has(segment)) || RISK_SEGMENTS.has(stem);
}

const DEFAULT_RULES = [
  {
    rule: 'CI',
    match: globMatcher(['.github/workflows/**', '.gitlab-ci.yml', '.circleci/**', 'Jenkinsfile', 'azure-pipelines.yml', 'bitbucket-pipelines.yml']),
  },
  {
    rule: 'migration',
    match: globMatcher(['**/migrations/**', '**/alembic/versions/**', 'db/migrate/**', 'database/migrations/**', 'prisma/migrations/**']),
  },
  { rule: 'auth/payment', match: hasRiskSegment },
  { rule: 'secrets file', match: globMatcher(['.env', '.env.*']) },
  { rule: 'harness', match: globMatcher([...CONFIG_NAMES, '.githooks/**', 'tools/guards/**']) },
];

/** Runs git in dir; trimmed stdout, or null on any failure. */
function git(dir, args) {
  const res = spawnSync('git', args, { cwd: dir, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] });
  return res.error || res.status !== 0 ? null : res.stdout.trim();
}

/** The classification and spec lookup of this project: config or defaults. */
function settings(dir) {
  const config = projectConfig(dir);
  const risk = (config && config.risk) || {};
  const specs = risk.specs || DEFAULT_SPECS;
  return {
    rules: risk.paths ? [{ rule: 'risk.paths', match: globMatcher(risk.paths) }] : DEFAULT_RULES,
    ignore: globMatcher(risk.ignore || []),
    specs,
    hint: risk.specs ? `a spec file matching ${specs.join(', ')}` : DEFAULT_SPEC_HINT,
  };
}

/** The rule group a project-relative path falls in, or null when it is not high risk. */
function classify(rel, { rules, ignore }) {
  if (ignore(rel)) return null;
  const hit = rules.find(({ match }) => match(rel));
  return hit ? hit.rule : null;
}

/**
 * Project-relative paths of the working-tree files matching the spec globs.
 * Each glob is walked from its folder before the first wildcard, no deeper
 * than the glob reaches (any depth with **).
 */
function specFiles(dir, globs) {
  const found = new Set();
  for (const glob of globs) {
    const matches = globMatcher([glob]);
    const parts = glob.split('/');
    const firstWild = parts.findIndex((part) => /[*?{[]/.test(part));
    if (firstWild < 0) {
      if (isFile(path.join(dir, glob))) found.add(glob);
      continue;
    }
    const base = parts.slice(0, firstWild).join('/');
    const depth = glob.includes('**') ? Infinity : parts.length - firstWild;
    walk(dir, base, depth, (rel) => {
      if (matches(rel)) found.add(rel);
    });
  }
  return [...found].sort();
}

function isFile(abs) {
  try {
    return fs.statSync(abs).isFile();
  } catch {
    return false;
  }
}

/** Calls visit(rel) for each file under dir/base, up to depth levels down. */
function walk(dir, base, depth, visit) {
  if (depth < 1) return;
  let entries;
  try {
    entries = fs.readdirSync(path.join(dir, base), { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const rel = base ? `${base}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(dir, rel, depth - 1, visit);
    } else if (entry.isFile() || (entry.isSymbolicLink() && isFile(path.join(dir, rel)))) {
      visit(rel);
    }
  }
}

/**
 * The names that cover a path: the path itself and each folder prefix ending
 * in / that is high risk itself (a file directly inside it would be
 * classified), so a spec naming src/ in passing does not cover src/auth/.
 */
function coveringNames(rel, s) {
  const parts = rel.split('/');
  const names = [rel];
  for (let i = 1; i < parts.length; i++) {
    const folder = `${parts.slice(0, i).join('/')}/`;
    if (classify(`${folder}x`, s)) names.push(folder);
  }
  return names;
}

/** True when the text names `name` as a whole path token (a sentence-ending period is allowed after it). */
function names(text, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?<![${PATH_CHARS}])${escaped}(?=$|[^${PATH_CHARS}]|\\.(?:$|[^${PATH_CHARS}]))`, 'm');
  return re.test(text);
}

const check = async function checkRiskSpec(targetDir) {
  const dir = targetDir || process.cwd();
  const skip = (message) => ({ exitCode: 0, skipped: true, name: NAME, data: { violations: [], message } });

  const s = settings(dir);
  const { mode, files } = changedFiles(dir, { includeManaged: true });
  if (mode === null) return skip('No git repository');
  if (mode !== 'staged') {
    return skip('Not a staged commit (last-commit mode): the specs are local (sdds/ is gitignored), so there is nothing to compare here (CI, an audit after the commit)');
  }

  const prefix = git(dir, ['rev-parse', '--show-prefix']) || '';
  const targets = [];
  for (const file of files) {
    if (!file.startsWith(prefix)) continue;
    const rel = file.slice(prefix.length);
    const rule = classify(rel, s);
    if (rule) targets.push({ file, rel, rule });
  }
  if (targets.length === 0) return skip('No high-risk file staged');

  // A spec counts only when changed at or after the last commit: an old spec
  // naming a path would otherwise cover every later change to it.
  const headSeconds = Number(git(dir, ['log', '-1', '--format=%ct'])) || 0;
  const specs = specFiles(dir, s.specs).map((rel) => {
    try {
      const abs = path.join(dir, rel);
      return { rel, text: fs.readFileSync(abs, 'utf-8'), fresh: fs.statSync(abs).mtimeMs >= headSeconds * 1000 };
    } catch {
      return { rel, text: '', fresh: false };
    }
  });

  const violations = [];
  for (const { file, rel, rule } of targets) {
    const own = coveringNames(rel, s);
    const candidates = [...new Set([...own, ...own.map((name) => `${prefix}${name}`)])];
    const naming = specs.filter(({ text }) => candidates.some((name) => names(text, name)));
    if (naming.some(({ fresh }) => fresh)) continue;
    const stale = naming.length > 0
      ? ` (${naming.map((spec) => spec.rel).join(', ')} names it but was last changed before the last commit: update it for this change)`
      : '';
    violations.push({
      file,
      rule,
      message: `High-risk file (${rule}) staged without a spec naming it: create ${s.hint} that names "${rel}" (or a high-risk folder prefix of it ending in /)${stale}`,
    });
  }

  return {
    exitCode: violations.length > 0 ? 1 : 0,
    skipped: false,
    name: NAME,
    data: {
      violations,
      message: violations.length > 0
        ? `${violations.length} high-risk file(s) staged without a spec naming them (${specs.length} spec file(s) read)`
        : `All ${targets.length} staged high-risk file(s) are named by a spec`,
    },
  };
};

module.exports = check;

if (require.main === module) {
  check(process.argv[2]).then((result) => {
    console.log(JSON.stringify(result, null, 2));
    process.exit(result.exitCode);
  });
}
