/**
 * CLC Harness — Main Orchestrator Controller
 * Coordinates auto-discovery, UI rendering, generator engine, and doctor checks.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { autoDetectStack } = require('./detector');
const { printBanner, printBox, promptOptions, printSuccess, partLines, colors } = require('./ui');
const { generateHarness } = require('./generator');
const { technologyNames } = require('./technologies/detector');
const { runDoctor } = require('./doctor');

/** Commands that only read state. Safe to run against any project. */
const READ_ONLY_COMMANDS = new Set(['help', '--help', '-h', 'version', '--version', '-v']);

/**
 * Flags that explicitly opt into the installation path. Everything else is
 * rejected: a destructive default is fixed by making the default non-destructive.
 */
const INSTALL_FLAGS = new Set(['--yes', '-y']);

/** Prints the plan instead of writing. Not an opt-in by itself. */
const DRY_RUN_FLAG = '--dry-run';

/** Opts guards the project does not have into an update. */
const ADD_GUARDS_FLAG = '--add-guards';

/** update only: print one JSON object (the plan and what is new) instead of text. */
const JSON_FLAG = '--json';

/** update only: install the role agents of these tools (`<claude,cursor,...|all>`). */
const ADD_AGENTS_FLAG = '--add-agents';

/**
 * Parses the arguments after `update`: at most one target dir, --dry-run,
 * --json (once), and the list flags `--add-guards <a,b|all>` and
 * `--add-agents <tools|all>` (or `--flag=<...>`), each once and with a value.
 * Guard names are checked against the stack's manifest and tool names against
 * src/role-agents.js by the updater, before any write.
 * @param {string[]} rest - Arguments without the `update` word
 * @returns {{ positionals: string[], dryRun: boolean, json: boolean, addGuards?: string[]|'all', addAgents?: string[]|'all' }|null}
 *   null when the input is not understood
 */
function parseUpdateArgs(rest) {
  const positionals = [];
  let dryRun = false;
  let json = false;
  const lists = { [ADD_GUARDS_FLAG]: undefined, [ADD_AGENTS_FLAG]: undefined };
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    let flag = null;
    let value = null;
    if (arg === DRY_RUN_FLAG) {
      dryRun = true;
      continue;
    } else if (arg === JSON_FLAG) {
      if (json) return null;
      json = true;
      continue;
    } else if (arg in lists) {
      flag = arg;
      value = rest[i + 1];
      if (value === undefined || value.startsWith('-')) return null;
      i++;
    } else if (Object.keys(lists).some((name) => arg.startsWith(`${name}=`))) {
      flag = arg.slice(0, arg.indexOf('='));
      value = arg.slice(flag.length + 1);
    } else if (arg.startsWith('-')) {
      return null;
    } else {
      positionals.push(arg);
      continue;
    }
    if (lists[flag] !== undefined) return null;
    const names = value.split(',').map((n) => n.trim()).filter(Boolean);
    if (names.length === 0) return null;
    lists[flag] = names.includes('all') ? 'all' : names;
  }
  if (positionals.length > 1) return null;
  return { positionals, dryRun, json, addGuards: lists[ADD_GUARDS_FLAG], addAgents: lists[ADD_AGENTS_FLAG] };
}

/**
 * Words AGENTS.md documents as agent commands (`clckernel test`, ...). They are
 * executed by the AI agent, not by this CLI; without this list they would be
 * taken as an install target directory.
 */
const AGENT_COMMANDS = new Set(['test', 'start', 'feature', 'fix', 'commit', 'guard', 'report-bug']);

const HELP_TEXT = `
${'clckernel'} — CLC Kernel: The AI Agent Governance Engine

USAGE
  clckernel <command> [targetDir]

READ-ONLY COMMANDS (do not modify your project's code or config)
  help, --help, -h        Show this help
  version, --version, -v  Print the installed version
  doctor [targetDir]      Run diagnostics on a project
  audit [targetDir] [--change <name>]
                          Run the installed audit orchestrators (tools/audit.js
                          and/or tools/audit.py) and print the summary. Writes
                          nothing, unless --change <name>: then the report and
                          receipt go to sdds/<name>/ (only there)
                          Checks staged changes, or the last commit if none

WRITES TO THE TARGET PROJECT
  update [targetDir]            Refresh tools, hooks, playbooks, IDE symlinks,
                                .gitignore and AGENTS.md. A kernel file you
                                edited is kept; the new version is written
                                next to it as <file>.clckernel-new. Only the
                                guards and mirrors you have are refreshed;
                                none are added
  --add-guards <a,b|all>        With update: also install these guards
  --add-agents <tools|all>      With update: install the role agents
                                (clckernel-builder implements an approved
                                SDD, clckernel-explorer searches read-only)
                                for these tools: claude, codex, copilot,
                                cursor, gemini, opencode; later updates
                                refresh them
  --json                        With update: print one JSON object (the plan,
                                the guards new since the installed version,
                                warnings, next steps) instead of text, for
                                agents; add --dry-run to write nothing
  journal <change> [targetDir]  Create the journal entry of an SDD change,
                                docs/Journal/<YYYY>/<timestamp>-<change>.md
                                (UTC; journal.dir in .clckernel.yaml), with
                                its frontmatter and the Context, Decision,
                                Alternatives and Consequences sections to
                                fill in from the SDD. <change> follows the
                                audit --change rule. Refuses a change that
                                already has an entry
  clckernel [targetDir] --yes   Provision the governance harness
  --dry-run                     With update or --yes: print the plan, write nothing

  Installation requires an explicit opt-in and an existing target directory.
  Bare \`clckernel\` runs the interactive confirmation flow; with no TTY it
  refuses to install.

AGENT COMMANDS
  test, start, feature, fix, commit, guard, report-bug are defined in
  AGENTS.md and are run by your AI agent, not by this CLI. report-bug: when
  the bug is in CLC Kernel itself, your agent prepares a report and the fork +
  pull request steps (or an issue) instead of patching kernel files.

EXAMPLES
  clckernel --help
  clckernel doctor .
  clckernel audit .
  clckernel audit . --change my-feature
  clckernel update .
  clckernel update . --dry-run
  clckernel update . --dry-run --json
  clckernel update . --add-guards check_skills
  clckernel update . --add-agents cursor,codex
  clckernel journal my-feature .
  clckernel . --yes
`;

/**
 * Reject any input that is not a recognized command or install flag.
 * The rejected tokens are echoed so the user can see what was not understood.
 * @param {string[]} args - Raw argv (without node/script)
 * @returns {number} Process exit code
 */
function rejectUnknownInput(args) {
  const rejected = args.join(' ');
  process.stderr.write(
    `\n❌ Unknown input: ${rejected}\n` +
      '   clckernel will not modify your project on unrecognized input.\n' +
      '   Run `clckernel --help` to see available commands.\n\n'
  );
  return 1;
}

/**
 * Explains that an AGENTS.md agent command is not a CLI command.
 * @param {string} word - The reserved word the user typed
 * @returns {number} Process exit code
 */
function rejectAgentCommand(word) {
  // report-bug also points to where kernel bugs go.
  const issues = word === 'report-bug' ? `   Known kernel bugs and new reports: ${require('../package.json').bugs.url}\n` : '';
  process.stderr.write(
    `\n❌ \`${word}\` is an agent command defined in AGENTS.md, not a CLI command.\n` +
      '   Ask your AI agent to run it, or run `clckernel --help` to see CLI commands.\n' +
      `${issues}\n`
  );
  return 1;
}

/**
 * Resolves a user-supplied directory and checks it exists and is a directory.
 * Prints the error itself so callers only decide the exit code.
 * @param {string|undefined} input - Raw path argument (cwd when absent)
 * @returns {string|null} Absolute path, or null when unusable
 */
function resolveExistingDir(input) {
  const dir = input ? path.resolve(input) : process.cwd();
  let stat;
  try {
    stat = fs.statSync(dir);
  } catch (e) {
    process.stderr.write(`\n❌ Target directory does not exist: ${dir}\n   Nothing was written.\n\n`);
    return null;
  }
  if (!stat.isDirectory()) {
    process.stderr.write(`\n❌ Target is not a directory: ${dir}\n   Nothing was written.\n\n`);
    return null;
  }
  return dir;
}

/**
 * `clckernel audit [dir] [--change <name>]`: runs every orchestrator installed
 * in dir/tools (audit.js, then audit.py) with cwd = dir. A mixed stack has
 * both, and each only discovers guards of its own language, so all of them
 * must run. --change is passed through (the orchestrators validate the name).
 * @param {string|undefined} input - Target directory argument
 * @param {string|null} [change] - SDD change name for the report, or null
 * @returns {number} Exit code: the first non-zero orchestrator status, else 0
 */
function runAudit(input, change = null) {
  const dir = resolveExistingDir(input);
  if (!dir) return 1;

  const candidates = [
    { file: 'audit.js', cmd: process.execPath },
    { file: 'audit.py', cmd: 'python3' },
  ];
  const orchestrators = candidates.filter((c) => fs.existsSync(path.join(dir, 'tools', c.file)));
  if (orchestrators.length === 0) {
    process.stderr.write(
      `\n❌ No audit orchestrator found in ${path.join(dir, 'tools')} (audit.js or audit.py).\n` +
        `   Install the harness first: clckernel ${input || '.'} --yes\n\n`
    );
    return 1;
  }

  let exitCode = 0;
  for (const orchestrator of orchestrators) {
    const orchestratorArgs = [path.join('tools', orchestrator.file), ...(change ? ['--change', change] : [])];
    const res = spawnSync(orchestrator.cmd, orchestratorArgs, {
      cwd: dir,
      stdio: 'inherit',
    });
    let status;
    if (res.error) {
      process.stderr.write(`\n❌ Could not run tools/${orchestrator.file}: ${res.error.message}\n\n`);
      status = 1;
    } else {
      status = res.status === null ? 1 : res.status;
    }
    if (status !== 0 && exitCode === 0) exitCode = status;
  }
  return exitCode;
}

/**
 * `audit` arguments: at most one target dir and one `--change <name>`.
 * @param {string[]} rest - Arguments after `audit`
 * @returns {{ targetDir?: string, change: string|null } | null} null on unknown input
 */
function parseAuditArgs(rest) {
  const out = { targetDir: undefined, change: null };
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg === '--change') {
      const name = rest[i + 1];
      if (out.change !== null || name === undefined || name.startsWith('-')) return null;
      out.change = name;
      i += 1;
    } else if (arg.startsWith('-') || out.targetDir !== undefined) {
      return null;
    } else {
      out.targetDir = arg;
    }
  }
  return out;
}

/**
 * `clckernel journal <change> [targetDir]`: creates the change's journal entry
 * (src/journal.js) and prints its path.
 * @param {string[]} args - Raw argv, starting with `journal`
 * @returns {number} Process exit code
 */
function runJournal(args) {
  const { createEntry, parseJournalArgs } = require('./journal');
  const parsed = parseJournalArgs(args.slice(1));
  if (!parsed) return rejectUnknownInput(args);
  const dir = resolveExistingDir(parsed.targetDir);
  if (!dir) return 1;
  try {
    const { rel } = createEntry(dir, parsed.change);
    process.stdout.write(`Created ${rel}\nFill in its sections from the SDD and stage it with the change.\n`);
    return 0;
  } catch (err) {
    if (err.name !== 'JournalError' && err.name !== 'ConfigError') throw err;
    process.stderr.write(`\n❌ ${err.message}\n   Nothing was written.\n\n`);
    return 1;
  }
}

async function runCli() {
  const args = process.argv.slice(2);
  const command = args[0];

  if (command && READ_ONLY_COMMANDS.has(command)) {
    if (command === 'version' || command === '--version' || command === '-v') {
      const { version } = require('../package.json');
      process.stdout.write(`clckernel v${version}\n`);
    } else {
      process.stdout.write(HELP_TEXT);
    }
    return;
  }

  if (args.some((a) => READ_ONLY_COMMANDS.has(a))) {
    process.exitCode = rejectUnknownInput(args);
    return;
  }

  if (AGENT_COMMANDS.has(command)) {
    process.exitCode = rejectAgentCommand(command);
    return;
  }

  if (command === 'audit') {
    const parsed = parseAuditArgs(args.slice(1));
    if (!parsed) {
      process.exitCode = rejectUnknownInput(args);
      return;
    }
    process.exitCode = runAudit(parsed.targetDir, parsed.change);
    return;
  }

  if (command === 'journal') {
    process.exitCode = runJournal(args);
    return;
  }

  if (command === 'doctor' || args.includes('--doctor')) {
    const target = args[1] && args[1] !== '--doctor' ? args[1] : (args[0] === 'doctor' ? null : args[0]);
    const failures = runDoctor(target ? path.resolve(target) : process.cwd());
    if (failures > 0) process.exitCode = 1;
    return;
  }

  if (command === 'update' || args.includes('--update')) {
    const rest = [...args];
    rest.splice(rest.indexOf(command === 'update' ? 'update' : '--update'), 1);
    const parsed = parseUpdateArgs(rest);
    if (!parsed) {
      process.exitCode = rejectUnknownInput(args);
      return;
    }
    const { runUpdate } = require('./updater');
    const target = parsed.positionals[0];
    await runUpdate(target ? path.resolve(target) : process.cwd(), { dryRun: parsed.dryRun, addGuards: parsed.addGuards, addAgents: parsed.addAgents, json: parsed.json });
    return;
  }

  // Everything below is destructive. Only reachable through an explicit command
  // or an explicit install flag.
  const flags = args.filter((a) => a.startsWith('-'));
  const positionals = args.filter((a) => !a.startsWith('-'));
  const unknownFlags = flags.filter((f) => !INSTALL_FLAGS.has(f) && f !== DRY_RUN_FLAG);
  const dryRun = flags.includes(DRY_RUN_FLAG);

  if (unknownFlags.length > 0 || positionals.length > 1) {
    process.exitCode = rejectUnknownInput(args);
    return;
  }

  if (positionals.length === 1 && AGENT_COMMANDS.has(positionals[0])) {
    process.exitCode = rejectAgentCommand(positionals[0]);
    return;
  }

  // A mistyped path must never become a freshly created directory.
  const targetDir = resolveExistingDir(positionals[0]);
  if (!targetDir) {
    process.exitCode = 1;
    return;
  }
  const explicitInstall = flags.some((f) => INSTALL_FLAGS.has(f));
  const isInteractive = Boolean(process.stdin.isTTY) && !process.env.CI;

  if (!explicitInstall && !isInteractive) {
    process.stderr.write(
      '\n❌ Refusing to install without an explicit opt-in.\n' +
        '   No TTY detected, so there is no confirmation prompt.\n' +
        '   Re-run with `clckernel --yes` to provision, or `clckernel --help`.\n\n'
    );
    process.exitCode = 1;
    return;
  }

  // The project config is read before the prompt and before any write: an
  // invalid one stops the install here.
  const { readProjectConfig } = require('./config');
  let projectConfig;
  try {
    projectConfig = readProjectConfig(targetDir);
  } catch (err) {
    if (err.name !== 'ConfigError') throw err;
    process.stderr.write(`\n❌ ${err.message}\n   Nothing was written.\n\n`);
    process.exitCode = 1;
    return;
  }
  for (const warning of projectConfig.warnings) process.stderr.write(`⚠ ${warning}\n`);

  // 1. Print Pro ASCII Banner
  printBanner();

  // 2. Auto-Detect Stack
  const detected = autoDetectStack(targetDir);

  // 3. Render Formatted Configuration Box
  printBox('🔍 CONFIGURACIÓN DETECTADA AUTOMÁTICAMENTE', [
    { label: '📁 Target', value: targetDir, badgeColor: colors.cyan },
    { label: '📦 Tipo de Proyecto', value: detected.projectType.toUpperCase(), badgeColor: colors.amber },
    { label: '🚀 Framework', value: detected.framework, badgeColor: colors.emerald },
    { label: '🎨 Estilos & UI', value: `${detected.styling} (${detected.uiLibrary})`, badgeColor: colors.violet },
    { label: '🧪 Test Runner', value: detected.testRunner, badgeColor: colors.cyan },
    { label: '🔒 Git Hooks', value: detected.gitHooks, badgeColor: colors.blue },
    // Multi-part repos: one row per part.
    ...partLines(detected).map((line) => ({ label: '🧩 Parte', value: line, badgeColor: colors.emerald })),
    // Detected technologies and their guards.
    ...technologyNames(detected.techTools).map((name) => ({ label: '🧰 Tecnología', value: name, badgeColor: colors.violet }))
  ]);

  // 4. Prompt User for Confirmation or Override
  const finalConfig = await promptOptions(detected, { targetDir });

  // 5. Generate Harness & Safeguards
  let s;
  if (Boolean(process.stdin.isTTY) && !process.env.CI) {
    const p = require('@clack/prompts');
    s = p.spinner();
    s.start('Configurando salvaguardas y motor de gobernanza...');
  }

  const { installedGuards, hook, plan } = generateHarness(targetDir, finalConfig, { dryRun, projectConfig }) || {};

  if (s) {
    s.stop(dryRun ? 'Plan listo (dry run).' : 'Salvaguardas y motor de gobernanza configurados.');
  }

  // 6. Render Pro Success Card (or, for a dry run, only the plan)
  const { printPlan } = require('./ui');
  if (dryRun) {
    if (plan) printPlan(plan, { dryRun: true });
    return;
  }
  printSuccess(targetDir, hook, finalConfig, installedGuards, plan);
  if (plan) printPlan(plan);
  // what to do next, true to this install.
  const { nextStepsLines } = require('./ui');
  console.log(`\n${nextStepsLines(hook, plan, finalConfig).join('\n')}\n`);
}

module.exports = { runCli };
