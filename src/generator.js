/**
 * CLC Kernel — Universal Provisioning Engine
 * Manifest-driven tool installation and dynamic pre-commit hook generation.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { readProjectConfig, globMatcher } = require('./config.js');
const { createIO, runWithIO, activeIO, currentIO, registeredPaths, MANAGED_REGISTRY } = require('./io');
const { FIRST_SESSION_SECTION, KERNEL_BUG_SECTION } = require('./onboarding');
const { renderSafeguards, stackLines, extraLines } = require('./safeguards');
const { sha256 } = require('./io');
const { AGENTS_FILE, provideAgentsMd } = require('./agents-md');

/**
 * Shell condition that decides at commit time whether an external tool runs.
 * Adapters declare it as `availableIf`; a tool without one falls back to
 * `command -v <extCLI or first word of the command>`. Files the tool
 * `requires` (relative to where it runs) are checked first. A compound
 * condition (&&, ||, ;, |) is grouped in braces so the redirect silences all
 * of it — `{ ...; }` is valid in both POSIX sh (husky hooks) and bash.
 * @param {object} tool - External tool descriptor
 * @returns {string}
 */
function availabilityCondition(tool) {
  const base = (tool.availableIf || `command -v ${tool.extCLI || tool.command.split(/\s+/)[0]}`).trim();
  const cond = withRequiredFiles(tool, base);
  return /&&|\|\||;|\|/.test(cond) ? `{ ${cond}; }` : cond;
}

/**
 * `cond` preceded by a `[ -f <file> ]` test for each file the tool
 * `requires` (e.g. tsc without a tsconfig.json prints its help and exits 1).
 * @param {object} tool - External tool descriptor
 * @param {string} cond - Shell condition
 * @returns {string}
 */
function withRequiredFiles(tool, cond) {
  const files = (tool.requires || []).map(f => `[ -f ${shellQuote(f)} ]`);
  return [...files, cond].join(' && ');
}

/**
 * Hook line for an external tool: run it when available (a failure aborts
 * the commit under `set -e`), otherwise say it was skipped instead of
 * omitting it silently.
 * @param {object} tool - External tool descriptor
 * @returns {string}
 */
function guardedCommand(tool, managed = []) {
  return `if ${availabilityCondition(tool)} >/dev/null 2>&1; then ${withManagedExcludes(tool, managed)}; ` +
    `else echo "clckernel: ${tool.name} not available, skipped"; fi`;
}

/**
 * Appends the harness's own files to a whole-project linter's exclusions.
 * A tool opts in with `excludeManaged: { flag, extensions }` (e.g. ruff's
 * --extend-exclude for .py); without managed files of those extensions the
 * command is unchanged.
 * @param {object} tool - External tool descriptor
 * @param {string[]} managed - Paths listed in the registry
 * @returns {string}
 */
function withManagedExcludes(tool, managed) {
  if (!tool.excludeManaged) return tool.command;
  const { flag, extensions } = tool.excludeManaged;
  const files = managed.filter(f => extensions.some(ext => f.endsWith(ext)));
  return files.length > 0 ? `${tool.command} ${flag} ${files.join(',')}` : tool.command;
}

/**
 * Reads the registry written by the last install/update (either format); []
 * when absent or malformed.
 * @param {string} targetDir - Target project root
 * @returns {string[]}
 */
function readManagedRegistry(targetDir) {
  return registeredPaths(targetDir);
}

/**
 * The sorted paths of every file this run installs into tools/, the registry
 * included: whole-project linters in the hook exclude them.
 * @param {string[]} toolFiles - File names installed into tools/
 * @returns {string[]}
 */
function managedToolPaths(toolFiles) {
  return [...new Set([...toolFiles.map(f => `tools/${f}`), MANAGED_REGISTRY])].sort();
}

/**
 * Writes the registry: every kernel-owned file
 * whose bytes are the kernel's after this run (tools/*, the hook, the skill),
 * with its sha256. Protected files are left out: their content is the
 * project's. The snapshot helpers (_changes.js/.py) drop these paths, and the
 * registry itself, from the files a guard evaluates.
 * @param {object} io - Active io session
 * @param {string} targetDir - Target project root
 */
function writeManagedRegistry(io, targetDir, technologies = [], extraGuards = [], agentsSections = {}, roleAgents = []) {
  const { version } = require('../package.json');
  // roleAgents (the tools, sorted) is written only once opted in, so other registries keep their bytes.
  const registry = {
    kernelVersion: version, technologies, extraGuards, agentsSections,
    ...(roleAgents.length > 0 ? { roleAgents } : {}),
    files: io.managedEntries(),
  };
  io.writeFile(path.join(targetDir, MANAGED_REGISTRY), JSON.stringify(registry, null, 2) + '\n');
}

/**
 * Builds the single tool manifest used both to copy guards into tools/ and to
 * generate the pre-commit hook, so every installed guard is also executed.
 * Technology tools (Celery, Redis, PostgreSQL, Docker) are inserted right
 * before check_custom, keeping the user-defined rules last; when the adapter
 * has no check_custom they are appended.
 * The adapter receives the project root, so an adapter may add guards whose
 * structure is present.
 * @param {object} adapter - Adapter with getTools(targetDir?)
 * @param {Array} [techTools] - Tools for detected technologies
 * @param {string} [targetDir] - Project root
 * @returns {Array} Merged tool manifest
 */
function buildToolManifest(adapter, techTools = [], targetDir) {
  const frameworkTools = adapter.getTools(targetDir);
  const checkCustomIdx = frameworkTools.findIndex(t => t.name === 'check_custom');
  if (checkCustomIdx < 0) return [...frameworkTools, ...techTools];
  return [
    ...frameworkTools.slice(0, checkCustomIdx),
    ...techTools,
    ...frameworkTools.slice(checkCustomIdx),
  ];
}

/** A guard is a manifest entry the kernel copies into tools/ (not an external CLI). */
function isGuard(tool) {
  return tool.language !== 'external' && !!tool.path;
}

/**
 * The manifest an install or update works with. A fresh install keeps every guard. An update keeps only the
 * guards the project has: those in the hashed registry plus those present in
 * tools/ (a protected or project-owned file with a kernel guard's name is
 * still installed); an old path-list registry, or none, means present files
 * only. `addGuards` (names, or 'all') opts more in. Every other guard is
 * recorded as available. Non-guard entries (external CLIs) are kept.
 * @param {object} io - Active io session
 * @param {Array} tools - Tool manifest
 * @param {string[]|'all'} [addGuards] - Guards to add on update
 * @returns {Array} The manifest to install and run in the hook
 */
function selectGuards(io, tools, addGuards) {
  if (io.mode !== 'update') return tools;
  const addAll = addGuards === 'all';
  const add = new Set(Array.isArray(addGuards) ? addGuards : []);
  const registered = new Set(io.registry.format === 'hashed' ? io.registry.paths : []);
  return tools.filter(tool => {
    if (!isGuard(tool)) return true;
    const rel = `tools/${tool.path}`;
    if (addAll || add.has(tool.name) || registered.has(rel) || io.exists(rel)) return true;
    if (newTechnology(io, tool)) {
      io.noteDetected(`${tool.name} (${tool.technology})`);
      return true;
    }
    io.noteAvailable(tool.name);
    return false;
  });
}

/**
 * True for a technology guard whose technology appeared since the last
 * install/update: the registry records the technologies detected then; one
 * not listed is new. A registry without the list (older releases) is a
 * baseline: nothing is new on that run (its guards are listed as available,
 * and the registry then records the current technologies), so a guard the
 * project removed is not brought back.
 * @param {object} io - Active io session (update)
 * @param {object} tool - Manifest entry
 * @returns {boolean}
 */
function newTechnology(io, tool) {
  if (!Array.isArray(tool.technologies) || tool.technologies.length === 0) return false;
  const known = io.registry.technologies;
  if (!Array.isArray(known)) return false;
  return tool.technologies.some(tech => !known.includes(tech));
}

/**
 * Catalog guards outside the stack's manifest: the ones requested with --add-guards and the ones an earlier
 * --add-guards recorded in the registry, as tool descriptors.
 * @param {object} io - Active io session
 * @param {Array} manifest - Guards of the stack's manifest
 * @param {string[]|'all'} [addGuards]
 * @returns {Array}
 */
function extraGuardTools(io, manifest, addGuards) {
  const { bundledGuard } = require('./catalog');
  const offered = new Set(manifest.filter(isGuard).map(tool => tool.name));
  const names = [...new Set([...(Array.isArray(addGuards) ? addGuards : []), ...(io.registry.extraGuards || [])])];
  return names.filter(name => !offered.has(name)).map(bundledGuard).filter(Boolean);
}

/** Technology ids of a detected config, sorted (recorded in the registry). */
function detectedTechnologies(config) {
  return [...new Set((config.techTools || []).flatMap(tool => tool.technologies || []))].sort();
}

/** Fallback files as guard descriptors (audit orchestrators excluded). */
function fallbackGuards(projectType) {
  const files = projectType === 'unknown' ? GENERIC_FALLBACK_FILES : LEGACY_FALLBACK_FILES;
  return files
    .filter(file => !/^audit\./.test(file))
    .map(file => ({ name: path.basename(file, path.extname(file)), language: path.extname(file).slice(1), path: file }));
}

/**
 * Names of the guards the stack's manifest offers (what --add-guards
 * accepts), in manifest order, once each.
 * @param {string} targetDir - Project root
 * @param {object} config - Detected config
 * @returns {string[]}
 */
function manifestGuardNames(targetDir, config) {
  const cfg = config || {};
  let guards;
  if (Array.isArray(cfg.parts) && cfg.parts.length > 0) {
    guards = buildPartsManifest(cfg.parts, cfg.techTools || [], targetDir).guards.filter(isGuard);
  } else if (cfg.adapter) {
    guards = buildToolManifest(cfg.adapter, cfg.techTools || [], targetDir).filter(isGuard);
  } else {
    guards = fallbackGuards(cfg.projectType);
  }
  return [...new Set(guards.map(tool => tool.name))];
}

/**
 * Guard block every hook starts with: the hook runs
 * no guard itself. It calls the audit orchestrators with --hook, and they
 * discover and run every guard once — the kernel guards installed for the
 * project and the project guards (top-level tools/ guards the kernel does not
 * own, and tools/guards/*) — exactly the set `clckernel audit` runs. Each
 * orchestrator runs when it is installed (a Python stack needs no node); one
 * that is missing hands its guards to the other, and with neither the commit
 * fails. A failing guard or a crashing orchestrator aborts the commit under
 * `set -e`. POSIX sh-safe.
 */
const ORCHESTRATOR_BLOCK = [
  '# Guards: the audit orchestrators run every guard in tools/ once (kernel and project guards).',
  '[ -f tools/audit.js ] || [ -f tools/audit.py ] || { echo "clckernel: no audit orchestrator in tools/" >&2; exit 1; }',
  'if [ -f tools/audit.js ]; then node tools/audit.js --hook; fi',
  'if [ -f tools/audit.py ]; then python3 tools/audit.py --hook; fi',
];

/** Value core.hooksPath takes when the harness owns the repo's hooks. */
const GITHOOKS_DIR = '.githooks';

function runGit(cwd, args) {
  const res = spawnSync('git', args, { cwd, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] });
  return { ok: !res.error && res.status === 0, out: (res.stdout || '').trim() };
}

/**
 * Points core.hooksPath at .githooks only when it is safe to do so:
 * (a) targetDir is the root of its git repository, and (b) the current value
 * is empty or already .githooks. Anything else (another hook manager such as
 * Husky, a monorepo subdirectory, no repository at all) is left untouched and
 * the manual command is printed instead.
 * @param {string} targetDir - Target project root
 * @returns {boolean} true when core.hooksPath is (now) .githooks
 */
function configureHooksPath(targetDir) {
  return configureHooksPathWithCommand(targetDir).active;
}

/**
 * configureHooksPath, also returning the command that activates the hook
 * when it was left inactive (the Next steps repeat it).
 * @param {string} targetDir - Target project root
 * @returns {{ active: boolean, activate: string|null }}
 */
function configureHooksPathWithCommand(targetDir) {
  const toplevel = runGit(targetDir, ['rev-parse', '--show-toplevel']);
  if (!toplevel.ok || !toplevel.out) {
    const activate = `git init && git config core.hooksPath ${GITHOOKS_DIR}`;
    console.warn(
      `Warning: ${targetDir} is not inside a git repository; core.hooksPath was not set.\n` +
        `  After \`git init\`, enable the hooks with: git config core.hooksPath ${GITHOOKS_DIR}`
    );
    return { active: false, activate };
  }

  const root = fs.realpathSync(toplevel.out);
  if (root !== fs.realpathSync(targetDir)) {
    const rel = path.join(path.relative(root, fs.realpathSync(targetDir)), GITHOOKS_DIR);
    const activate = `git -C "${root}" config core.hooksPath ${rel}`;
    console.warn(
      `Warning: ${targetDir} is not the root of its git repository (${root}); core.hooksPath was not set.\n` +
        `  To use these hooks for the whole repository run: ${activate}`
    );
    return { active: false, activate };
  }

  // Only the repository's own value means another hook manager owns it; a
  // global/system value (a user-wide hooks dir) is overridden by a local one.
  const current = localHooksPath(targetDir);
  if (current === GITHOOKS_DIR) return { active: true, activate: null };
  if (current) {
    const activate = `git config core.hooksPath ${GITHOOKS_DIR}`;
    console.warn(
      `Warning: core.hooksPath is already set to "${current}" (another hook manager?); it was left unchanged.\n` +
        `  To run the CLC Kernel hooks instead run: ${activate}`
    );
    return { active: false, activate };
  }

  const inherited = runGit(targetDir, ['config', '--get', 'core.hooksPath']).out;
  if (inherited && inherited !== GITHOOKS_DIR) {
    console.warn(
      `Note: a global core.hooksPath is configured ("${inherited}"). This repository gets its own local\n` +
        `  core.hooksPath=${GITHOOKS_DIR}, which overrides it here; hooks in "${inherited}" do not run for this repository.`
    );
  }

  const active = currentIO(targetDir).gitConfig(targetDir, 'core.hooksPath', GITHOOKS_DIR);
  return { active, activate: active ? null : `git config core.hooksPath ${GITHOOKS_DIR}` };
}

/** The repository's own (local scope) core.hooksPath; '' when unset. */
function localHooksPath(targetDir) {
  return runGit(targetDir, ['config', '--get', '--local', 'core.hooksPath']).out;
}

/** core.hooksPath values that mean Husky (v9: .husky/_, older: .husky) runs the hooks. */
const HUSKY_HOOKS_PATHS = new Set(['.husky', '.husky/_']);

/** True when Husky is the active hook manager of the repository at targetDir. */
function huskyActive(targetDir) {
  const current = localHooksPath(targetDir).replace(/\/+$/, '');
  return HUSKY_HOOKS_PATHS.has(current);
}

/**
 * Writes the pre-commit hook where git will run it: .husky/pre-commit only when
 * Husky is active for a frontend project; otherwise .githooks/pre-commit, with
 * core.hooksPath set through configureHooksPath (and its safety checks).
 * The orchestrator block (every guard) comes first, then the external tools.
 * @param {string} targetDir - Target project root
 * @param {boolean} isFront - Frontend project (may use Husky)
 * @param {string[]} commands - External tool lines
 * @param {string} banner - Text echoed when the hook starts
 * @returns {{ file: string, active: boolean, activate: string|null }} Hook path
 *   relative to targetDir, whether git runs it and, when not, the command that
 *   activates it
 */
function writeHook(targetDir, isFront, commands, banner) {
  const useHusky = isFront && huskyActive(targetDir);
  const hookDir = path.join(targetDir, useHusky ? '.husky' : GITHOOKS_DIR);
  const hookFile = path.join(hookDir, 'pre-commit');

  const lines = [];
  if (useHusky) {
    lines.push('#!/usr/bin/env sh');
    // The husky bootstrap only exists with older Husky installs. Source it only
    // then, so a generated hook never points at a missing file.
    if (fs.existsSync(path.join(hookDir, '_', 'husky.sh'))) {
      lines.push('. "$(dirname -- "$0")/_/husky.sh"');
    }
  } else {
    lines.push('#!/usr/bin/env bash');
  }
  // Fail closed: any failing guard aborts the commit, not just the last one.
  lines.push('set -e');
  lines.push(`echo "${banner}"`);
  lines.push('');
  lines.push(...ORCHESTRATOR_BLOCK);
  lines.push(...commands);

  // Generated per project: overwritten only when it still matches the
  // registry's hash.
  const file = path.posix.join(useHusky ? '.husky' : GITHOOKS_DIR, 'pre-commit');
  const status = currentIO(targetDir).writeManaged(file, lines.join('\n') + '\n', { mode: '755' });

  const { active, activate } = useHusky ? { active: true, activate: null } : configureHooksPathWithCommand(targetDir);
  return { file, active, status, activate };
}

/**
 * Generates a pre-commit hook dynamically from the adapter's tool manifest.
 * The hook goes to .husky/pre-commit only for a frontend project whose
 * core.hooksPath already points at Husky; everything else uses .githooks.
 *
 * External CLIs (language === 'external', e.g. tsc, ruff, cargo) are wrapped in
 * a runtime availability check (see guardedCommand): the hook runs them when
 * the project has them at commit time and prints a "skipped" notice otherwise,
 * so installing a tool later needs no `clckernel update`.
 *
 * @param {object} adapter - Adapter with getTools() and projectType
 * @param {string} targetDir - Target project root
 * @param {Array} [tools] - Resolved tool manifest (see buildToolManifest).
 *   Defaults to adapter.getTools() when omitted.
 * @param {string[]} [managed] - Registered harness files (see writeManagedRegistry);
 *   defaults to the registry on disk
 * @returns {{ file: string, active: boolean }} The hook written and whether git runs it
 */
function generateHookFromManifest(adapter, targetDir, tools = adapter.getTools(), managed = readManagedRegistry(targetDir)) {
  const commands = tools
    .filter(tool => tool.command && tool.language === 'external')
    .map(tool => guardedCommand(tool, managed));
  return writeHook(targetDir, adapter.projectType === 'frontend', commands, `Running CLC Kernel ${adapter.name} Safeguards...`);
}

/** Single-quoted shell word (part dirs are already restricted to safe names). */
function shellQuote(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`;
}

/**
 * Hook line for an external tool of a part: it runs inside the part's dir, in a subshell so the cd does
 * not leak. A failing tool fails the subshell, and with it the hook under
 * `set -e`; a missing one prints a skip notice naming the dir.
 * @param {object} tool - External tool descriptor
 * @param {string} dir - Part dir relative to the root ('.' for the root)
 * @param {string[]} managed - Registered harness files (root-relative)
 * @returns {string}
 */
function partGuardedCommand(tool, dir, managed = []) {
  // Exclusions are relative to where the tool runs: only harness files inside the part apply.
  const local = dir === '.' ? managed : managed
    .filter(f => f.startsWith(`${dir}/`))
    .map(f => f.slice(dir.length + 1));
  const skip = `else echo "clckernel: ${tool.name} (${dir}) not available, skipped"; fi`;
  const bin = dir === '.' ? null : nodeBinOf(tool);
  if (bin) return `( cd ${shellQuote(dir)} && ${hoistedNodeBody(tool, bin, dir, local)} ${skip} )`;
  const body = `if ${availabilityCondition(tool)} >/dev/null 2>&1; then ${withManagedExcludes(tool, local)}; ${skip}`;
  return dir === '.' ? body : `( cd ${shellQuote(dir)} && ${body} )`;
}

/**
 * Name of the node_modules binary a Node-based external tool runs: its
 * availableIf is `[ -x node_modules/.bin/<bin> ]` and its command `npx <bin> ...`.
 * @param {object} tool - External tool descriptor
 * @returns {string|null}
 */
function nodeBinOf(tool) {
  const match = /^\[ -x node_modules\/\.bin\/([\w.@-]+) \]$/.exec((tool.availableIf || '').trim());
  if (!match) return null;
  return new RegExp(`^npx ${match[1].replace(/[.]/g, '\\.')}(\\s|$)`).test(tool.command) ? match[1] : null;
}

/**
 * `if/elif` branches of a part's Node tool: the
 * part's own node_modules/.bin/<bin> first, then the one hoisted to the
 * repository root by npm/yarn/pnpm workspaces. The branch runs the binary it
 * found (not npx), with cwd = the part dir. The caller appends the else/fi.
 * @param {object} tool - External tool descriptor (see nodeBinOf)
 * @param {string} bin - Binary name
 * @param {string} dir - Part dir relative to the root (not '.')
 * @param {string[]} local - Managed files relative to the part dir
 * @returns {string}
 */
function hoistedNodeBody(tool, bin, dir, local) {
  const args = withManagedExcludes(tool, local).slice(`npx ${bin}`.length);
  const up = dir.split('/').filter(Boolean).map(() => '..').join('/');
  return [`node_modules/.bin/${bin}`, `${up}/node_modules/.bin/${bin}`]
    .map((exe, i) => `${i === 0 ? 'if' : 'elif'} ${withRequiredFiles(tool, `[ -x ${exe} ]`)}; then ${exe}${args};`)
    .join(' ');
}

/**
 * Tool manifest of a multi-part repo:
 * the guards of every part, once each (by file), with the technology tools
 * before the user-defined rules (check_custom), then each part's external
 * tools tagged with the part dir.
 * @param {Array<{dir: string, adapter: object}>} parts - config.parts
 * @param {Array} techTools - Tools for detected technologies
 * @param {string} targetDir - Project root
 * @returns {{ guards: Array, externals: Array<{tool: object, dir: string}> }}
 */
function buildPartsManifest(parts, techTools, targetDir) {
  const guards = [];
  const custom = [];
  const externals = [];
  const seen = new Set();
  const add = (list, tool) => {
    const key = tool.path || `${tool.name}:${tool.command}`;
    if (seen.has(key)) return;
    seen.add(key);
    list.push(tool);
  };
  for (const part of parts) {
    for (const tool of part.adapter.getTools(path.join(targetDir, part.dir))) {
      if (tool.language === 'external') {
        const key = `${part.dir}\0${tool.name}`;
        if (!seen.has(key)) {
          seen.add(key);
          externals.push({ tool, dir: part.dir });
        }
      } else {
        add(tool.name === 'check_custom' ? custom : guards, tool);
      }
    }
  }
  for (const tool of techTools) add(guards, tool);
  return { guards: [...guards, ...custom], externals };
}

/**
 * Writes the hook of a multi-part repo: every guard once from the root, then
 * each part's external tools in its dir. The hook goes to .husky only when a
 * part is frontend and Husky is active (same rule as a single stack).
 * @param {object} config - Multi-part config
 * @param {string} targetDir - Project root
 * @param {{ guards: Array, externals: Array }} manifest - From buildPartsManifest
 * @param {string[]} managed - Registered harness files
 * @returns {{ file: string, active: boolean }}
 */
function generatePartsHook(config, targetDir, manifest, managed) {
  const commands = manifest.externals.map(({ tool, dir }) => partGuardedCommand(tool, dir, managed));
  const isFront = config.parts.some(p => p.adapter.projectType === 'frontend');
  const names = [...new Set(config.parts.map(p => p.adapter.name))].join(' + ');
  return writeHook(targetDir, isFront, commands, `Running CLC Kernel ${names} Safeguards...`);
}

/** Audit orchestrator that discovers guards of each language. */
const ORCHESTRATORS = { '.js': 'audit.js', '.py': 'audit.py' };

/**
 * Copies one audit orchestrator per guard language installed in tools/:
 * audit.js discovers only .js guards and audit.py only .py ones, so a mixed
 * set (e.g. Next.js + docker_guard.py) gets both. With no guards at all,
 * audit.js is installed: Node is the one runtime known to exist.
 * @param {string} targetDir - Target project root
 * @param {string[]} copiedFiles - tools/ file names copied for this project
 * @returns {string[]} File names written into tools/
 */
function installOrchestrators(targetDir, copiedFiles) {
  const wanted = new Set(copiedFiles.map(f => ORCHESTRATORS[path.extname(f)]).filter(Boolean));
  if (wanted.size === 0) wanted.add('audit.js');
  const written = [];
  for (const file of wanted) {
    const src = path.join(__dirname, '..', 'tools', file);
    if (!fs.existsSync(src)) continue;
    currentIO(targetDir).copyManaged(src, `tools/${file}`, { mode: '755' });
    written.push(file);
  }
  return written;
}

/**
 * Shared modules the diff-based guards import from their own directory, by
 * guard language: the snapshot helper and the config reader it uses, so a config added after install works without
 * `clckernel update`.
 */
const SNAPSHOT_HELPERS = { '.js': ['_changes.js', '_config.js', 'yaml.js'], '.py': ['_changes.py', '_config.py', '_yaml.py'] };

/**
 * Installs tools from an adapter's manifest into the target tools/ directory.
 * Only copies tools with valid descriptors. External CLIs are skipped (no file to copy).
 * Copies the audit orchestrator(s) matching the installed guards' languages.
 * @param {string} targetDir - Target project root
 * @param {Array} manifest - Tool manifest from adapter.getTools()
 * @param {object} config - Project config (projectType, framework, testRunner)
 * @returns {{ installed: string[], written: string[] }} Names of the guards copied,
 *   and every file name written into tools/
 */
function installToolsFromManifest(targetDir, manifest, config) {
  const sourceToolsDir = path.join(__dirname, '..', 'tools');
  const isFront = config.projectType === 'frontend';

  // tools/ must exist before anything is copied into it. Provisioning a project
  // that has no tools/ yet used to throw ENOENT on the first copyFileSync.
  currentIO(targetDir).mkdir(path.join(targetDir, 'tools'));

  // Validate descriptors: skip + warn tools missing required fields
  const validTools = manifest.filter(tool => {
    if (!tool.name || !tool.language || !tool.command) {
      console.warn(`Warning: tool "${tool.name || '(unnamed)'}" skipped - missing name, language, or command`);
      return false;
    }
    return true;
  });

  // Copy only custom tools with valid paths (skip external CLIs and empty paths)
  const installed = [];
  const copiedPaths = [];
  validTools.forEach(tool => {
    if (tool.language === 'external' || !tool.path) return;
    const srcFile = path.join(sourceToolsDir, tool.path);
    if (fs.existsSync(srcFile)) {
      currentIO(targetDir).copyManaged(srcFile, `tools/${tool.path}`, { mode: '755' });
      installed.push(tool.name);
      copiedPaths.push(tool.path);
    } else {
      console.warn(`Warning: tool "${tool.path}" declared by adapter but not found in bundled tools/. Skipping.`);
    }
  });

  const written = [...copiedPaths, ...installOrchestrators(targetDir, copiedPaths)];

  // check_custom.js parses the project YAML config, so the generated project
  // must ship the parser alongside it.
  if (validTools.some(tool => tool.path === 'check_custom.js')) {
    written.push(...installYamlModule(targetDir));
  }
  written.push(...installSnapshotHelpers(targetDir, copiedPaths));
  written.push(...installGuardHelpers(targetDir, copiedPaths));
  written.push(...installModuleTypeMarker(targetDir, written));
  return { installed, written };
}

/**
 * Sibling modules a guard requires beyond the snapshot helpers: the JS/JSX source scanner of the guards that read code or tags.
 */
const GUARD_HELPERS = {
  'check_query_efficiency.js': ['_jscode.js'],
  'check_mcp_contracts.js': ['_jscode.js'],
  'check_a11y.js': ['_jscode.js'],
  'check_performance.js': ['_jscode.js'],
  'check_seo.js': ['_jscode.js'],
  'check_ui_reuse.js': ['_jscode.js'],
  'check_responsive.js': ['_jscode.js'],
};

/**
 * Copies the helpers (GUARD_HELPERS) of the guards copied into tools/.
 * @param {string} targetDir - Target project root
 * @param {string[]} copiedFiles - tools/ file names copied for this project
 * @returns {string[]} File names written into tools/
 */
function installGuardHelpers(targetDir, copiedFiles) {
  const helpers = new Set(copiedFiles.flatMap(f => GUARD_HELPERS[f] || []));
  const written = [];
  for (const file of helpers) {
    const src = path.join(__dirname, '..', 'tools', file);
    if (!fs.existsSync(src)) continue;
    currentIO(targetDir).copyManaged(src, `tools/${file}`);
    written.push(file);
  }
  return written;
}

/** tools/package.json the kernel writes next to its JS files. */
const MODULE_TYPE_MARKER = `${JSON.stringify({ type: 'commonjs' }, null, 2)}\n`;

/**
 * Writes tools/package.json = { "type": "commonjs" } when any JS file was
 * written into tools/. The guards are CommonJS; without their own package
 * scope Node applies the project's, and a project with "type": "module" would
 * load every tools/*.js as ESM and crash on require. Kernel-owned: an existing
 * project tools/package.json is kept (the ownership rule in src/io.js).
 *
 * @param {string} targetDir - Target project root
 * @param {string[]} writtenFiles - tools/ file names written for this project
 * @returns {string[]} File names written into tools/
 */
function installModuleTypeMarker(targetDir, writtenFiles) {
  if (!writtenFiles.some(f => path.extname(f) === '.js')) return [];
  currentIO(targetDir).writeManaged('tools/package.json', MODULE_TYPE_MARKER);
  return ['package.json'];
}

/**
 * Copies the zero-dependency YAML parser into the target's tools/ directory.
 *
 * It deliberately does NOT go into the consumer's src/: that directory belongs
 * to the project, and writing there both pollutes it and silently overwrites a
 * consumer file that happens to be named yaml.js. tools/ is the directory the
 * harness provisions and owns.
 *
 * @param {string} targetDir - Target project root
 * @returns {string[]} File names written into tools/
 */
function installYamlModule(targetDir) {
  const yamlSrc = path.join(__dirname, '..', 'tools', 'yaml.js');
  if (!fs.existsSync(yamlSrc)) return [];
  currentIO(targetDir).copyManaged(yamlSrc, 'tools/yaml.js');
  return ['yaml.js'];
}

/**
 * Copies the snapshot helper each installed guard imports as a sibling:
 * _changes.js (with its config reader _config.js and yaml.js) when any JS file
 * was copied into tools/, _changes.py (with _config.py and _yaml.py) when any
 * Python file was (technology guards can bring Python guards to a Node
 * stack). A stack without Python tools stays free of Python files. The `_`
 * prefix keeps the helpers out of the audit orchestrators' guard discovery.
 *
 * @param {string} targetDir - Target project root
 * @param {string[]} copiedFiles - tools/ file names copied for this project
 * @returns {string[]} File names written into tools/
 */
function installSnapshotHelpers(targetDir, copiedFiles) {
  const helpers = new Set(copiedFiles.flatMap(f => SNAPSHOT_HELPERS[path.extname(f)] || []));
  const written = [];
  for (const file of helpers) {
    const src = path.join(__dirname, '..', 'tools', file);
    if (!fs.existsSync(src)) continue;
    currentIO(targetDir).copyManaged(src, `tools/${file}`);
    written.push(file);
  }
  return written;
}

/** Generic harness for an unknown stack: Node is guaranteed (the user ran npx). */
const GENERIC_FALLBACK_FILES = ['audit.js', 'scan_secrets.js'];

/** Legacy fallback set, used when a stack was forced (frontend/backend) without an adapter. */
const LEGACY_FALLBACK_FILES = [
  'audit.js', 'audit.py',
  'scan_secrets.js', 'scan_secrets.py',
  'check_custom.js', 'check_custom.py',
  'check_responsive.js', 'check_seo.js',
  'check_db_efficiency.py'
];

/**
 * Installs a minimal fallback tool set when no adapter is provided.
 * An unknown stack gets only the JS audit orchestrator and secret scan; a
 * forced frontend/backend type keeps the legacy set.
 * @param {string} targetDir - Target project root
 * @param {string} [projectType] - Detected or forced project type
 * @param {(file: string) => boolean} [keep] - Files to install (update: the selected guards)
 * @returns {{ installed: string[], written: string[] }} Names of the guards copied
 *   (orchestrators excluded), and every file name written into tools/
 */
function installFallbackTools(targetDir, projectType, keep = () => true) {
  const sourceToolsDir = path.join(__dirname, '..', 'tools');
  const fallbackFiles = (projectType === 'unknown' ? GENERIC_FALLBACK_FILES : LEGACY_FALLBACK_FILES).filter(keep);

  const installed = new Set();
  const written = [];
  fallbackFiles.forEach(file => {
    const srcFile = path.join(sourceToolsDir, file);
    if (fs.existsSync(srcFile)) {
      currentIO(targetDir).copyManaged(srcFile, `tools/${file}`, { mode: '755' });
      written.push(file);
      const name = path.basename(file, path.extname(file));
      if (name !== 'audit') installed.add(name);
    }
  });

  if (fallbackFiles.includes('check_custom.js')) {
    written.push(...installYamlModule(targetDir));
  }
  written.push(...installSnapshotHelpers(targetDir, fallbackFiles));
  written.push(...installGuardHelpers(targetDir, fallbackFiles));
  written.push(...installModuleTypeMarker(targetDir, written));
  return { installed: [...installed], written };
}

/**
 * Generates a minimal generic pre-commit hook when no adapter is available:
 * the orchestrators run the installed fallback guards.
 * @param {string} targetDir - Target project root
 * @param {string} projectType - 'frontend', 'backend' or 'unknown'
 * @returns {{ file: string, active: boolean }} The hook written and whether git runs it
 */
function generateFallbackHook(targetDir, projectType) {
  return writeHook(targetDir, projectType === 'frontend', [], 'Running CLC Kernel Safeguards...');
}

/**
 * AGENTS.md of a multi-part repo: one
 * law with a table of the parts and each part's stack rules grouped.
 * @param {object} config - Multi-part config
 * @param {{ installed: Set<string>, manifest: Set<string> }|null} [state] - Installed
 *   guards (update); null: every manifest guard (install). See src/safeguards.js.
 * @returns {string}
 */
function partsAgentsMd(config, state = null) {
  const testRunner = "the part's test runner (see Parts)";
  const rows = config.parts.map(p => `| \`${p.dir}\` | ${p.adapter.name} | ${p.adapter.testRunner} |`).join('\n');
  const covered = new Set();
  const sections = config.parts.map((p, i) => `### 2.${i + 1} Core AI Safeguards — \`${p.dir}\` (${p.adapter.name})
${stackLines(p.adapter.getSafeguards(p.styling), state, covered).map(s => `- ${s}`).join('\n')}`).join('\n\n');
  const techLines = extraLines(config.techTools, state, covered);
  const techSection = techLines.length === 0 ? '' : `\n\n### 2.${config.parts.length + 1} Technology guards (whole repository)
${techLines.map(s => `- ${s}`).join('\n')}`;
  return `# CLC Kernel ${config.projectType.toUpperCase()} (${config.parts.length} parts) — AGENTS

This document is the **authoritative law** for AI agents working in this repository.
Forged by **CLC Kernel: The AI Agent Governance Engine**.

> **RULE #0: MANDATORY EXECUTION OVERRIDE RULE (NO EXCEPTIONS)**
> Even when the user issues a direct or urgent fix request ("fix this bug", "fix this error", "quick fix"):
> YOU ARE STRICTLY FORBIDDEN from modifying source code directly without completing the full quality harness:
> 1. **Research & Root Cause Analysis:** Investigate tracebacks and inspect affected files before editing.
> 2. **TDD Verification (Red Phase):** Write a failing regression test first (${testRunner}).
> 3. **Clean Architecture Implementation (Green Phase):** Make the test pass maintaining layer isolation.
> 4. **Mandatory Educational Audit Gate:** Execute \`node tools/audit.js\` or \`python tools/audit.py\` and output the Educational Code Summary to stdout.
> NEVER declare success or skip verification commands for quick fixes.

## Parts
This repository has ${config.parts.length} code parts. The guards in \`tools/\` run once from the repository root; each part's external tools (linters, test runners) run inside the part's directory. A changed file's tests belong to the same part as the file.

| Directory | Stack | Test runner |
|---|---|---|
${rows}

## 1. The Loop (Every Task)
1. **Research** — Inspect codebase / docs before writing code.
2. **Plan** — Write an SDD under \`sdds/{change-name}/\`. SDDs live 100% locally and are gitignored.
3. **Test** (TDD) — Write failing test first (${testRunner}).
4. **Implement** — Make test pass.
5. **Verify & Audit** — Run \`node tools/audit.js --change {change-name}\` or \`python tools/audit.py --change {change-name}\` (report + receipt in \`sdds/{change-name}/\`; without \`--change\` nothing is written).
6. **DoD** — Lint, typecheck, tests, coverage, docs, memory.
7. **Commit** — Pre-commit hook runs automated guards.
8. **PR** — Generate PR body.

## 2. Core AI Safeguards (per part)

${sections}${techSection}

${commandTable(testRunner)}
${KERNEL_BUG_SECTION}
${FIRST_SESSION_SECTION}`;
}

/**
 * Text of the `## ` section starting at `heading` (the heading line up to the
 * next `## ` heading or the end), or null when the document has no such line.
 * @param {string} text - Markdown document
 * @param {string} heading - Full heading line, e.g. '## Parts'
 * @returns {{ start: number, end: number, text: string }|null}
 */
function markdownSection(text, heading) {
  let start = text.startsWith(`${heading}\n`) ? 0 : text.indexOf(`\n${heading}\n`);
  if (start < 0) return null;
  if (start > 0) start += 1;
  const next = text.indexOf('\n## ', start + heading.length);
  const end = next < 0 ? text.length : next + 1;
  return { start, end, text: text.slice(start, end) };
}

/**
 * The kernel-owned AGENTS.md sections of a detected config: the Parts table and the per-part
 * safeguards of a multi-part repo, or section 2 of a single stack the base
 * adapter renders. Each is { heading, text } as install writes it.
 * @param {object} config - Detected config
 * @param {{ installed: Set<string>, manifest: Set<string> }|null} [state] - Installed
 *   guards (update); null: every manifest guard (install)
 * @returns {Array<{ heading: string, text: string }>}
 */
function kernelAgentsSections(config, state = null) {
  if (Array.isArray(config.parts) && config.parts.length > 0) {
    const fresh = partsAgentsMd(config, state);
    return ['## Parts', '## 2. Core AI Safeguards (per part)']
      .map(heading => ({ heading, section: markdownSection(fresh, heading) }))
      .filter(({ section }) => section)
      .map(({ heading, section }) => ({ heading, text: section.text }));
  }
  const adapter = config.adapter;
  if (!adapter || adapter.projectType === 'agent-os') return [];
  const heading = `## 2. Core AI Safeguards (${adapter.name})`;
  const lines = renderSafeguards(adapter.getSafeguards(config.styling), config.techTools, state).map(s => `- ${s}`).join('\n');
  return [{ heading, text: `${heading}\n${lines}\n` }];
}

/** sha256 of a section's text as compared: without trailing whitespace. */
const sectionHash = (text) => sha256(Buffer.from(text.trimEnd(), 'utf-8'));

/**
 * Keeps the kernel-owned sections of AGENTS.md (kernelAgentsSections) in step
 * with the project, without overwriting edits:
 *   - a section equal to the fresh text is left as it is;
 *   - with `refresh` (update), a section whose text hashes to what the
 *     registry recorded (the kernel wrote it and nobody edited it) is
 *     rewritten; every other byte of the document is kept;
 *   - a section that differs and was edited, or has no recorded hash (an
 *     older install), keeps AGENTS.md untouched: the refreshed document is
 *     written to AGENTS.md.clckernel-new (io.protect) instead.
 * A section the document does not have is never added. When this run kept an
 * AGENTS.md without kernel rules, the document is the proposal it wrote next
 * to it, so accepting it gives the lines of the installed guards.
 * @param {object} io - Active io session
 * @param {string} targetDir - Project root
 * @param {object} config - Detected config
 * @param {{ installed: Set<string>, manifest: Set<string> }|null} state - See kernelAgentsSections
 * @param {{ refresh?: boolean }} [options] - false (install): only record hashes
 * @returns {object} heading -> sha256 of the section as the kernel last wrote it, for the registry
 */
function syncAgentsSections(io, targetDir, config, state, { refresh = false } = {}) {
  const recorded = io.registry.agentsSections || {};
  const { agentsRules, protected: kept, written } = io.plan();
  const proposal = agentsRules === 'missing' ? kept.find(entry => entry.path === AGENTS_FILE) : null;
  if (agentsRules === 'missing' && !proposal) return {}; // update.exclude
  const current = io.read(path.join(targetDir, proposal ? proposal.newPath : AGENTS_FILE));
  if (!current) return {};
  // The sections of a document this run wrote are the kernel's.
  const own = !!proposal || written.includes(AGENTS_FILE);
  const original = current.toString('utf-8');
  const hashes = {};
  const pending = [];
  let edited = false;
  let text = original;
  for (const { heading, text: fresh } of kernelAgentsSections(config, state)) {
    const section = markdownSection(text, heading);
    if (!section) continue;
    if (section.text.trimEnd() === fresh.trimEnd()) {
      hashes[heading] = sectionHash(fresh);
      continue;
    }
    if (recorded[heading]) hashes[heading] = recorded[heading];
    if (!refresh) continue;
    if (!own && recorded[heading] !== sectionHash(section.text)) edited = true;
    // The section keeps its own trailing blank lines (the spacing before the next heading).
    const trailing = /\s*$/.exec(section.text)[0];
    text = text.slice(0, section.start) + fresh.trimEnd() + trailing + text.slice(section.end);
    pending.push({ heading, sha: sectionHash(fresh) });
  }
  if (pending.length === 0) return hashes;
  if (edited) {
    io.protect('AGENTS.md', text, 'kernel sections edited locally, or no recorded hash: merge the new safeguards by hand');
    return hashes;
  }
  const status = proposal
    ? io.protect(AGENTS_FILE, text, proposal.reason)
    : io.writeFile(path.join(targetDir, AGENTS_FILE), text);
  if (status !== 'excluded') {
    for (const { heading, sha } of pending) hashes[heading] = sha;
  }
  return hashes;
}

/**
 * Guard names a run leaves installed, and the ones the stack's full manifest
 * offers: the input of the AGENTS.md safeguard lines (src/safeguards.js).
 * @param {object} io - Active io session
 * @param {Array} full - The stack's guards before selection (extras excluded)
 * @param {Array} selected - The guards this run installed or kept
 * @param {string[]} installedNames - Names installToolsFromManifest copied
 * @returns {{ installed: Set<string>, manifest: Set<string> }}
 */
function installedState(io, full, selected, installedNames) {
  const names = new Set(installedNames);
  const installed = new Set(selected
    .filter(tool => isGuard(tool) && names.has(tool.name) && io.exists(`tools/${tool.path}`))
    .map(tool => tool.name));
  return { installed, manifest: new Set(full.filter(isGuard).map(tool => tool.name)) };
}

/**
 * The "Universal Command Interface" section shared by the generated AGENTS.md
 * files (fallback and multi-part). `clckernel update` looks for its rows.
 * @param {string} testRunner - Shown in the `clckernel test` row
 * @returns {string}
 */
function commandTable(testRunner) {
  return `## 3. Universal Command Interface (All LLMs & Agents)
When given a command matching \`clckernel <action>\` or \`/clckernel <action>\`, execute the deterministic state machine below:

| Command | Lifecycle Phase | Mandatory Execution Protocol |
|---|---|---|
| \`clckernel feature <name>\` | New Feature | 1. Research affected layers.<br>2. Author local spec in \`sdds/{name}/spec.md\`.<br>3. Present HIT review to user and wait for approval.<br>4. Write failing test (Red Phase).<br>5. Implement clean code (Green Phase).<br>6. Run \`node tools/audit.js --change {name}\` (or \`audit.py --change {name}\`). |
| \`clckernel fix <issue>\` | Bug Fix | 1. Investigate root cause (no code edits).<br>2. Reproduce with failing test (Red Phase).<br>3. Minimal surgical fix respecting Clean Arch (Green Phase).<br>4. Run audit gate without skipping. |
| \`clckernel test\` | Verification | Run test suite (\`${testRunner}\`) and verify clean pass (exit code 0). |
| \`clckernel audit\` | Verification | Run \`npx clckernel audit [dir] [--change <name>]\` (every installed orchestrator: \`tools/audit.js\` and/or \`tools/audit.py\`) and output the Educational Summary; only \`--change\` writes the report to \`sdds/<name>/\`. |
| \`clckernel doctor\` | Diagnostics | Run \`npx clckernel doctor [dir]\`: checks AGENTS.md, sdds/, tools/, the pre-commit hook and that the guard scripts load. |
| \`clckernel commit <message>\` | Version Control | Run full audit, verify tests pass, ensure no changes outside SDD scope, and commit with conventional commits (never add AI attribution). |
| \`clckernel report-bug <summary>\` | Kernel Bug | The root cause is in a kernel-owned file: never patch it here; offer a temporary \`.clckernel.yaml\` workaround, prepare a bug report and explain the fork + pull request path (or an issue), and wait for approval (\`reference/report-bug.md\`). |
| \`clckernel guard create <name>\` | Safeguards | Scaffold a new guard script in the stack's native language in \`tools/guards/\`. |
| \`clckernel update\` | Maintenance | Non-destructive update: run \`npx clckernel update [dir]\` (\`--dry-run\` previews, \`--add-guards <a,b\\|all>\` adds guards); refreshes kernel tools, hook, playbooks & symlinks (preserves SDDs, project guards, edited files & \`.clckernel.yaml\`). |
| \`clckernel start\` | Setup | Scan codebase and propose a governance plan; if the harness is missing, install it with \`npx clckernel . --yes\`. \`.clckernel.yaml\` is optional: write it only for settings that differ from the defaults. |
`;
}

/**
 * Generate a harness for a target project from its detected stack
 * (`configOrNull`; null falls back to generic provisioning).
 * The project's .clckernel.yaml is read first: an
 * invalid one throws its ConfigError before anything is written. A caller
 * that already read it (update, the CLI) passes `options.projectConfig`.
 * @param {string} targetDir - Project root
 * @param {object|null} configOrNull - Detected stack config
 * @param {{ dryRun?: boolean, knownHashes?: object, addGuards?: string[]|'all', addAgents?: string[],
 *   projectConfig?: { file: string|null, config: object, warnings: string[] } }} [options]
 */
function generateHarness(targetDir, configOrNull, options = {}) {
  let projectConfig = options.projectConfig;
  if (!projectConfig) {
    projectConfig = readProjectConfig(targetDir);
    for (const warning of projectConfig.warnings) console.warn(`Warning: ${warning}`);
  }
  const withConfig = { ...options, projectConfig };
  // One io session per install: reuse the caller's (update)
  // or open one, real or dry-run.
  const active = activeIO();
  if (active) return generateHarnessWith(active, targetDir, configOrNull, withConfig);
  const io = createIO({
    root: targetDir,
    dryRun: !!options.dryRun,
    knownHashes: options.knownHashes,
    exclude: globMatcher(projectConfig.config.update.exclude),
  });
  const result = runWithIO(io, () => generateHarnessWith(io, targetDir, configOrNull, withConfig));
  if (result && typeof result === 'object' && !Array.isArray(result) && 'installedGuards' in result) {
    return { ...result, plan: io.plan() };
  }
  return result;
}

function generateHarnessWith(io, targetDir, configOrNull, options = {}) {
  // A null/absent config falls back to generic provisioning.
  const config = configOrNull || {};
  const { projectConfig } = options;

  const multiPart = Array.isArray(config.parts) && config.parts.length > 0;

  // Step 1: Provision directories + AGENTS.md
  if (multiPart) {
    // Directories and .gitignore as any adapter provisions them; the law file
    // is the multi-part one, never written over a project's own AGENTS.md.
    config.parts[0].adapter.provision(targetDir, { ...config, skipAgentsMd: true });
    provideAgentsMd(io, targetDir, partsAgentsMd(config));
  } else if (config.adapter) {
    config.adapter.provision(targetDir, config);
  } else {
    // Fallback: create directory structure + AGENTS.md
    const isFront = config.projectType === 'frontend';
    // Unknown stack: a Generic AGENTS.md with no stack-specific rules.
    const isGeneric = config.projectType === 'unknown';
    const frameworkLabel = isGeneric ? 'Generic' : (config.framework || 'Generic');
    const testRunner = isGeneric ? "the project's test runner" : (config.testRunner || 'npm test');

    io.mkdir(path.join(targetDir, 'docs', 'Journal'));
    io.mkdir(path.join(targetDir, 'docs', 'Architecture'));
    io.mkdir(path.join(targetDir, 'docs', 'Development'));
    io.mkdir(path.join(targetDir, 'sdds'));
    io.mkdir(path.join(targetDir, 'tools'));

    const { ensureGitignoreEntries } = require('./gitignore');
    ensureGitignoreEntries(targetDir);
    const gitkeep = path.join(targetDir, 'sdds', '.gitkeep');
    if (!io.exists(gitkeep)) io.writeFile(gitkeep, '');

    const agentsContent = `# CLC Kernel ${frameworkLabel} (${(config.projectType || 'unknown').toUpperCase()}) — AGENTS

This document is the **authoritative law** for AI agents working in this repository.
Forged by **CLC Kernel: The AI Agent Governance Engine**.

> **RULE #0: MANDATORY EXECUTION OVERRIDE RULE (NO EXCEPTIONS)**
> Even when the user issues a direct or urgent fix request ("fix this bug", "fix this error", "quick fix"):
> YOU ARE STRICTLY FORBIDDEN from modifying source code directly without completing the full quality harness:
> 1. **Research & Root Cause Analysis:** Investigate tracebacks and inspect affected files before editing.
> 2. **TDD Verification (Red Phase):** Write a failing regression test first (${testRunner}).
> 3. **Clean Architecture Implementation (Green Phase):** Make the test pass maintaining layer isolation.
> 4. **Mandatory Educational Audit Gate:** Execute \`node tools/audit.js\` or \`python tools/audit.py\` and output the Educational Code Summary to stdout.
> NEVER declare success or skip verification commands for quick fixes.

## 1. The Loop (Every Task)
1. **Research** — Inspect codebase / docs before writing code.
2. **Plan** — Write an SDD under \`sdds/{change-name}/\`. SDDs live 100% locally and are gitignored.
3. **Test** (TDD) — Write failing test first (${testRunner}).
4. **Implement** — Make test pass.
5. **Verify & Audit** — Run \`node tools/audit.js --change {change-name}\` or \`python tools/audit.py --change {change-name}\` (report + receipt in \`sdds/{change-name}/\`; without \`--change\` nothing is written).
6. **DoD** — Lint, typecheck, tests, coverage, docs, memory.
7. **Commit** — Pre-commit hook runs automated guards.
8. **PR** — Generate PR body.

## 2. Core AI Safeguards
${isFront ? `- UI Component Reuse First protocol (agent-enforced; not checked by a guard for this stack)
- Responsive & Mobile-First Adaptability Guard
- SEO, GEO & Web Performance Guard
- Clean Architecture protocol (agent-enforced; no layer guard installed for this stack)
- Secret & Client Exposure Guard
- Accessibility & ARIA protocol (agent-enforced; not checked by a guard for this stack)
- Zod API contracts (agent-enforced; \`clckernel update --add-guards check_api_contracts\` adds the guard)
- Next/Image & Tree-Shaking protocol (agent-enforced; not checked by a guard for this stack)
- Storybook story coverage (agent-enforced; \`clckernel update --add-guards check_storybook\` adds the guard)
- Educational Audit Gate
- Memory protocol (agent-enforced; Engram / Graphify optional, not checked by a guard)` : isGeneric ? `- Wait for Audit Gate
- Secret Leak Guard (tools/scan_secrets.js, run by the pre-commit hook)
- Scope protocol (agent-enforced; not checked by a guard)
- TDD protocol (agent-enforced; no verifier installed for this stack)
- Memory protocol (agent-enforced; Engram / Graphify optional, not checked by a guard)` : `- Wait for Audit Gate
- Scope protocol (agent-enforced; not checked by a guard)
- TDD protocol (agent-enforced; no verifier installed for this stack)
- Secret Leak Guard
- Clean Architecture protocol (agent-enforced; no layer guard installed for this stack)
- N+1 Heuristic (ORM-like calls inside loops, Python AST)
- Migration Reversibility protocol (agent-enforced; no migration guard installed for this stack)
- Memory protocol (agent-enforced; Engram / Graphify optional, not checked by a guard)`}

${commandTable(testRunner)}
${KERNEL_BUG_SECTION}
${FIRST_SESSION_SECTION}`;
    // A project's own AGENTS.md is never overwritten: it holds
    // invariants the template cannot know about.
    provideAgentsMd(io, targetDir, agentsContent);
  }

  // Steps 2-3: Install tools and generate the pre-commit hook from the same
  // manifest, so every guard copied into tools/ is also run by the hook.
  // The registry of everything written into tools/ is recorded before the hook
  // is generated, so whole-project linters can exclude those files.
  let installedGuards;
  let hook;
  // On update only the guards the project has (plus --add-guards) are
  // installed and run.
  const { addGuards } = options;
  let extras = [];
  let state = null;
  if (multiPart) {
    const full = buildPartsManifest(config.parts, config.techTools || [], targetDir);
    extras = extraGuardTools(io, full.guards, addGuards);
    const manifest = { ...full, guards: selectGuards(io, [...full.guards, ...extras], addGuards) };
    const { installed, written } = installToolsFromManifest(targetDir, manifest.guards, config);
    installedGuards = installed;
    state = installedState(io, full.guards, manifest.guards, installed);
    hook = generatePartsHook(config, targetDir, manifest, managedToolPaths(written));
  } else if (config.adapter) {
    const full = buildToolManifest(config.adapter, config.techTools || [], targetDir);
    extras = extraGuardTools(io, full, addGuards);
    const manifest = selectGuards(io, [...full, ...extras], addGuards);
    const { installed, written } = installToolsFromManifest(targetDir, manifest, config);
    installedGuards = installed;
    state = installedState(io, full, manifest, installed);
    hook = generateHookFromManifest(config.adapter, targetDir, manifest, managedToolPaths(written));
  } else {
    const fallback = fallbackGuards(config.projectType);
    const kept = new Set(selectGuards(io, fallback, addGuards).map(tool => tool.path));
    const keep = file => /^audit\./.test(file) || kept.has(file);
    const { installed } = installFallbackTools(targetDir, config.projectType, keep);
    extras = extraGuardTools(io, fallback, addGuards);
    if (extras.length > 0) installed.push(...installToolsFromManifest(targetDir, extras, config).installed);
    installedGuards = installed;
    hook = generateFallbackHook(targetDir, config.projectType);
  }

  // Step 4: Install LLM Conversational CLI & Agent Context
  installAgenticCLI(targetDir, projectConfig.config.mirrors.list);
  // Role agents: only with update --add-agents <tools>, then refreshed by every run.
  const roleAgents = installRoleAgents(io, options.addAgents || [], io.registry.roleAgents,
    projectConfig.config.agents.models);

  // Step 5: The kernel-owned AGENTS.md sections follow the installed guards on
  // update (an edited one is kept, its proposal goes to AGENTS.md.clckernel-new);
  // install records what it wrote. Rendered on install with every manifest guard.
  const update = io.mode === 'update';
  const agentsSections = syncAgentsSections(io, targetDir, config, update ? state : null, { refresh: update });

  // Step 6: Record what the kernel owns now, with hashes.
  const extraNames = extras.map(tool => tool.name).filter(name => installedGuards.includes(name)).sort();
  writeManagedRegistry(io, targetDir, detectedTechnologies(config), extraNames, agentsSections, roleAgents);

  return { installedGuards, hook };
}

/**
 * Installs or refreshes the role agents (clckernel-builder, clckernel-explorer)
 * of each tool as kernel-owned files: an edited one is kept and the new version
 * goes to <file>.clckernel-new. A `requested` tool (update --add-agents) gets
 * both files; a `recorded` tool (the registry's roleAgents) refreshes only the
 * files the project kept: one it deleted is its decision, as with a deleted IDE
 * mirror, and is noted as skipped. A tool with no file kept leaves the list.
 * A model set in agents.models is written into that tool's file; otherwise the
 * shipped file (templates/role-agents/<tool>/) is copied as is.
 * @param {object} io - Active io session
 * @param {string[]} requested - Tools of update --add-agents
 * @param {string[]} recorded - Tools the registry records
 * @param {object} models - agents.models of .clckernel.yaml
 * @returns {string[]} The tools the run leaves installed, sorted
 */
function installRoleAgents(io, requested, recorded, models = {}) {
  const { ROLES, ROLE_AGENT_TOOLS, projectPath, templatePath, renderRoleAgent } = require('./role-agents');
  const installed = [];
  for (const tool of ROLE_AGENT_TOOLS) {
    const wanted = requested.includes(tool);
    if (!wanted && !recorded.includes(tool)) continue;
    let kept = false;
    for (const role of ROLES) {
      const rel = projectPath(tool, role);
      if (!wanted && !io.exists(rel)) {
        io.noteRoleAgentSkipped(rel);
        continue;
      }
      const model = (models[tool] || {})[role];
      if (model) io.writeManaged(rel, renderRoleAgent(tool, role, model));
      else io.copyManaged(templatePath(tool, role), rel);
      kept = true;
    }
    if (kept) installed.push(tool);
  }
  io.noteRoleAgents(installed);
  return installed;
}

/** AI IDE mirrors (symlinks to AGENTS.md) install creates when the config lists none. */
const DEFAULT_MIRRORS = [
  'CLAUDE.md',                               // Cursor / Claude Desktop / Windsurf
  'GEMINI.md',                               // Gemini / Project IDX
  '.cursorrules',                            // Cursor legacy
  '.cursor/rules/clckernel_context.mdc',     // Cursor modern (MDC)
  '.github/copilot-instructions.md',         // GitHub Copilot
  '.antigravity/rules.md'                    // Antigravity (Local Agent)
];

/**
 * Installs the conversational CLI skill (SKILL.md and its playbooks) and the
 * AI IDE mirrors of AGENTS.md: the config's mirrors.list, or DEFAULT_MIRRORS.
 * @param {string} targetDir - Project root
 * @param {string[]|null} [mirrors] - mirrors.list of the project config
 */
function installAgenticCLI(targetDir, mirrors) {
  const io = currentIO(targetDir);
  // 1. Crear el Directorio de Skills
  const skillRel = '.agents/skills/clckernel_cli';
  io.mkdir(path.join(targetDir, skillRel, 'reference'));

  // 2. Inyectar el SKILL.md Maestro y Playbooks de Referencia
  const bundledSkillDir = path.join(__dirname, '..', '.agents', 'skills', 'clckernel_cli');
  const bundledSkillFile = path.join(bundledSkillDir, 'SKILL.md');
  const bundledRefDir = path.join(bundledSkillDir, 'reference');

  if (fs.existsSync(bundledSkillFile)) {
    io.copyManaged(bundledSkillFile, `${skillRel}/SKILL.md`);
  }

  if (fs.existsSync(bundledRefDir)) {
    const playbooks = fs.readdirSync(bundledRefDir);
    for (const pb of playbooks) {
      const srcPb = path.join(bundledRefDir, pb);
      if (fs.statSync(srcPb).isFile()) {
        io.copyManaged(srcPb, `${skillRel}/reference/${pb}`);
      }
    }
  }

  // 3. Crear Symlinks Dinámicos al AGENTS.md (El Single Source of Truth)
  const sourceFile = 'AGENTS.md';
  const symlinks = Array.isArray(mirrors) ? mirrors : DEFAULT_MIRRORS;

  symlinks.forEach(link => {
    const linkPath = path.join(targetDir, link);
    const relPath = path.relative(path.dirname(linkPath), path.join(targetDir, sourceFile));

    try {
      // Only replace an existing symlink (a stale mirror needs refreshing).
      // A regular file belongs to the consumer: unlinking it would destroy
      // their own rules, so leave it in place instead. An update never
      // creates a mirror the project does not have.
      io.mirror(relPath, linkPath);
    } catch (e) {
      // Ignorar fallos de permisos o symlinks existentes
    }
  });
}

module.exports = {
  generateHarness, generateHookFromManifest, buildToolManifest, configureHooksPath, manifestGuardNames, syncAgentsSections,
};
