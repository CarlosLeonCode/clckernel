/**
 * An existing AGENTS.md and the kernel rules (src/agents-md.js). After
 * install or update, either AGENTS.md has the kernel rules or the output says
 * it does not and where they are; text the project wrote is never changed.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { createTmpProject, teardown } = require('./helpers');
const { autoDetectStack } = require('../src/detector');
const { generateHarness } = require('../src/generator');
const { updateHarness } = require('../src/updater');
const { runDoctor } = require('../src/doctor');

const CLI = path.join(__dirname, '..', 'bin', 'cli.js');
const NEW = 'AGENTS.md.clckernel-new';
const CUSTOM = '# Our rules\n\nWe write our own: año, "quotes".\r\nNo final line break';
const pkg = (extra) => `${JSON.stringify({ name: 'x', private: true, ...extra })}\n`;

// The blocks Next.js writes, found by their markers and replaced whole.
const block = (kind, body = 'This is NOT the Next.js you know') => `<!-- BEGIN:nextjs-${kind} -->\n# ${body}\n\nRead the docs first.\n<!-- END:nextjs-${kind} -->`;
const NEXT_FILE = `${block('agent-rules')}\n`;

const NEXT = { 'package.json': pkg({ dependencies: { next: '16.0.0', react: '19.0.0' } }) };
const STACKS = {
  'single stack': NEXT,
  'multi-part': {
    'package.json': pkg({ workspaces: ['apps/*'] }),
    'apps/web/package.json': pkg({ name: 'web', dependencies: { next: '16.0.0' } }),
    'apps/site/package.json': pkg({ name: 'site', dependencies: { astro: '5.0.0' } }),
    'apps/site/astro.config.mjs': 'export default {};\n',
  },
  fallback: { 'README.md': '# x\n' },
  'agent-os': { 'skills/triage/SKILL.md': '---\nname: triage\ndescription: Sorts tickets. Use when a ticket arrives.\n---\n\nHITL: ask first.\n' },
};

const read = (dir, rel = 'AGENTS.md') => fs.readFileSync(path.join(dir, rel), 'utf-8');
const write = (dir, text, rel = 'AGENTS.md') => fs.writeFileSync(path.join(dir, rel), text);
const has = (dir, rel) => fs.existsSync(path.join(dir, rel));
const plain = (text) => text.replace(/\x1b\[[0-9;]*m/g, '');

function quietly(fn) {
  const { log, warn } = console;
  console.log = () => {};
  console.warn = () => {};
  try {
    return fn();
  } finally {
    console.log = log;
    console.warn = warn;
  }
}

const install = (dir, options) => quietly(() => generateHarness(dir, autoDetectStack(dir), options)).plan;
const update = (dir, options) => quietly(() => updateHarness(dir, options)).plan;
const cli = (dir, ...args) => {
  const res = spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf-8', env: { ...process.env, CI: '1' } });
  return { ...res, out: plain(res.stdout) };
};

/** Runs fn in a temporary project and removes it. */
function inProject(files, fn) {
  const dir = createTmpProject(files);
  try {
    return fn(dir);
  } finally {
    teardown(dir);
  }
}

/** The AGENTS.md an install writes when there is none. */
const freshRules = (files) => inProject(files, (dir) => {
  install(dir);
  return read(dir);
});

/** Removes a guard as a project does: its file and its registry entry. */
function dropGuard(dir, name) {
  const file = `tools/${name}.js`;
  fs.rmSync(path.join(dir, file));
  const registry = JSON.parse(read(dir, 'tools/.clckernel-managed.json'));
  registry.files = registry.files.filter((entry) => entry.path !== file);
  write(dir, JSON.stringify(registry), 'tools/.clckernel-managed.json');
}

const agentsEntry = (plan) => plan.protected.find((p) => p.path === 'AGENTS.md');

describe('AGENTS.md that only holds generated Next.js blocks', () => {
  const FILES = {
    'the rules block': NEXT_FILE,
    'the feedback block': `${block('agent-feedback')}\n`,
    'the upgrade block': `${block('agent-upgrade')}\n`,
    'the three blocks with blank lines': `\n${['agent-rules', 'agent-feedback', 'agent-upgrade'].map((k) => block(k)).join('\n\n')}\n\n`,
    'CRLF line breaks and no final one': block('agent-rules').replace(/\n/g, '\r\n'),
  };
  for (const [name, original] of Object.entries(FILES)) {
    it(`${name}: the rules go first and the file follows, byte for byte`, () => {
      const rules = freshRules(NEXT);
      inProject({ ...NEXT, 'AGENTS.md': original }, (dir) => {
        const plan = install(dir);
        assert.strictEqual(read(dir), `${rules}\n${original}`);
        assert.ok(plan.written.includes('AGENTS.md'));
        assert.strictEqual(plan.agentsRules, 'present');
        assert.strictEqual(agentsEntry(plan), undefined);
        assert.ok(!has(dir, NEW));
      });
    });
  }

  for (const [name, files] of Object.entries(STACKS)) {
    it(`${name}: install, and update of a project installed without rules`, () => {
      const rules = freshRules(files);
      for (const run of [install, update]) {
        inProject({ ...files, 'AGENTS.md': NEXT_FILE }, (dir) => {
          assert.strictEqual(run(dir).agentsRules, 'present');
          assert.ok(read(dir).endsWith(`\n\n${NEXT_FILE}`));
          assert.match(read(dir), /RULE #0/);
          if (run === install) assert.strictEqual(read(dir), `${rules}\n${NEXT_FILE}`);
        });
      }
    });
  }

  it('a second run, install or update, changes nothing', () => {
    inProject({ ...NEXT, 'AGENTS.md': NEXT_FILE }, (dir) => {
      install(dir);
      const first = read(dir);
      assert.match(first, /RULE #0/);
      for (const run of [install, update, update]) {
        const plan = run(dir);
        assert.strictEqual(read(dir), first);
        assert.ok(!plan.written.includes('AGENTS.md'));
        assert.strictEqual(agentsEntry(plan), undefined);
      }
    });
  });

  it('Next.js can still replace its block: nothing else changes', () => {
    inProject({ ...NEXT, 'AGENTS.md': NEXT_FILE }, (dir) => {
      install(dir);
      const before = read(dir);
      assert.match(before, /RULE #0/);
      const end = '<!-- END:nextjs-agent-rules -->';
      const from = before.indexOf('<!-- BEGIN:nextjs-agent-rules -->');
      const to = before.indexOf(end) + end.length;
      const fresh = block('agent-rules', 'Newer text');
      write(dir, before.slice(0, from) + fresh + before.slice(to));
      update(dir);
      assert.strictEqual(read(dir), `${before.slice(0, from)}${fresh}\n`);
    });
  });

  it('update writes the lines of the guards the project has, without a second proposal', () => {
    inProject({ ...NEXT, 'AGENTS.md': NEXT_FILE }, (dir) => {
      install(dir);
      const all = read(dir);
      dropGuard(dir, 'check_seo');
      write(dir, NEXT_FILE);
      const registry = JSON.parse(read(dir, 'tools/.clckernel-managed.json'));
      delete registry.agentsSections;
      write(dir, JSON.stringify(registry), 'tools/.clckernel-managed.json');
      const plan = update(dir);
      assert.strictEqual(agentsEntry(plan), undefined);
      assert.ok(!has(dir, NEW));
      assert.notStrictEqual(read(dir), all);
      assert.ok(read(dir).endsWith(`\n\n${NEXT_FILE}`));
    });
  });

  it('an empty file gets the rules', () => {
    const rules = freshRules(NEXT);
    inProject({ ...NEXT, 'AGENTS.md': '' }, (dir) => {
      assert.strictEqual(install(dir).agentsRules, 'present');
      assert.strictEqual(read(dir), rules);
    });
  });
});

describe('AGENTS.md written by the project, without kernel rules', () => {
  for (const [name, files] of Object.entries(STACKS)) {
    it(`${name}: kept byte for byte, the rules and its text go to ${NEW}`, () => {
      const rules = freshRules(files);
      inProject({ ...files, 'AGENTS.md': CUSTOM }, (dir) => {
        for (const run of [install, update]) {
          const plan = run(dir);
          assert.strictEqual(read(dir), CUSTOM);
          assert.strictEqual(read(dir, NEW), `${rules}\n${CUSTOM}`);
          assert.strictEqual(plan.agentsRules, 'missing');
          assert.strictEqual(agentsEntry(plan).newPath, NEW);
          assert.match(agentsEntry(plan).reason, /no kernel rules/);
          assert.ok(!plan.written.includes('AGENTS.md'));
        }
      });
    });
  }

  it('a generated block and one line of the project is a document of the project', () => {
    for (const original of [`${NEXT_FILE}\nUse pnpm.\n`, `# Title\n${NEXT_FILE}`, `${NEXT_FILE}<!-- BEGIN:nextjs-agent-feedback -->\nno end\n`]) {
      inProject({ ...NEXT, 'AGENTS.md': original }, (dir) => {
        assert.strictEqual(install(dir).agentsRules, 'missing');
        assert.strictEqual(read(dir), original);
        assert.ok(read(dir, NEW).endsWith(`\n\n${original}`));
      });
    }
  });

  it('accepting the proposal ends it, and later updates keep its guard lines in step', () => {
    inProject({ ...NEXT, 'AGENTS.md': CUSTOM }, (dir) => {
      install(dir);
      fs.renameSync(path.join(dir, NEW), path.join(dir, 'AGENTS.md'));
      const accepted = read(dir);
      let plan = update(dir);
      assert.strictEqual(plan.agentsRules, 'present');
      assert.strictEqual(agentsEntry(plan), undefined);
      assert.strictEqual(read(dir), accepted);
      dropGuard(dir, 'check_seo');
      plan = update(dir);
      assert.strictEqual(agentsEntry(plan), undefined);
      assert.notStrictEqual(read(dir), accepted);
      assert.ok(read(dir).endsWith(`\n\n${CUSTOM}`));
    });
  });

  it('a heading or a table row like the kernel\'s does not change the file nor drop the rules from the proposal', () => {
    const original = '# Ours\n\n## Parts\nTwo teams.\n\n| Command | What |\n|---|---|\n| `clckernel start` | Set up |\n';
    inProject({ ...STACKS['multi-part'], 'AGENTS.md': original }, (dir) => {
      install(dir);
      assert.strictEqual(update(dir).agentsRules, 'missing');
      assert.strictEqual(read(dir), original);
      assert.match(read(dir, NEW), /RULE #0/);
      assert.ok(read(dir, NEW).endsWith(`\n\n${original}`));
    });
  });

  it('a dry run reports the same and writes nothing', () => {
    for (const [original, status] of [[CUSTOM, 'missing'], [NEXT_FILE, 'present']]) {
      for (const run of [install, update]) {
        inProject({ ...NEXT, 'AGENTS.md': original }, (dir) => {
          const plan = run(dir, { dryRun: true });
          assert.strictEqual(plan.agentsRules, status);
          assert.strictEqual(plan.written.includes('AGENTS.md'), status === 'present');
          assert.strictEqual(!!agentsEntry(plan), status === 'missing');
          assert.strictEqual(read(dir), original);
          assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['AGENTS.md', 'package.json']);
        });
      }
    }
  });

  it('update.exclude: [AGENTS.md] leaves it alone, without a proposal', () => {
    const config = { '.clckernel.yaml': 'update:\n  exclude: [AGENTS.md]\n' };
    for (const original of [CUSTOM, NEXT_FILE]) {
      for (const run of [install, update]) {
        inProject({ ...NEXT, ...config, 'AGENTS.md': original }, (dir) => {
          const plan = run(dir);
          assert.strictEqual(read(dir), original);
          assert.ok(!has(dir, NEW));
          assert.strictEqual(agentsEntry(plan), undefined);
          assert.strictEqual(plan.agentsRules, 'missing');
          assert.ok(plan.excluded.includes('AGENTS.md'));
        });
      }
    }
    inProject({ ...NEXT, ...config }, (dir) => {
      assert.strictEqual(install(dir).agentsRules, 'missing');
      assert.ok(!has(dir, 'AGENTS.md'));
    });
  });
});

describe('AGENTS.md that has the kernel rules, rewritten by the project', () => {
  const DOCS = {
    'RULE #0 kept, headings renamed': '# House law\n\n> Rule #0: research, red, green, audit.\n\n## How we work\nText.\n',
    'the command table kept': '# House law\n\n## Universal Command Interface\nText.\n',
    'the signature of a stack document': '# House law\nForged by **CLC Kernel: The AI Agent Governance Engine**.\n',
    'the signature of an agent-os document': '# House law\nGoverned by **CLC Kernel: The Universal AI Agent Governance Engine**.\n',
    'the signature of the first versions': '# House law\nForged by **CLC Forge: The AI Agent Governance Engine**.\n',
  };
  for (const [name, original] of Object.entries(DOCS)) {
    it(`${name}: untouched and not reported`, () => {
      inProject({ ...NEXT, 'AGENTS.md': original }, (dir) => {
        const plan = install(dir);
        assert.strictEqual(plan.agentsRules, 'present');
        assert.strictEqual(agentsEntry(plan), undefined);
        assert.strictEqual(read(dir), original);
        assert.ok(!has(dir, NEW));
      });
    });
  }

  it('a new AGENTS.md is reported as having them', () => {
    for (const files of Object.values(STACKS)) inProject(files, (dir) => assert.strictEqual(install(dir).agentsRules, 'present'));
  });
});

describe('what the CLI prints', () => {
  const LOADED = /AGENTS\.md, sdds\/, docs\/Journal\/ precargados/;
  const FOLLOWS = /it follows AGENTS\.md/;

  it('install: the summary and the next steps say the rules are missing and where they are', () => {
    inProject({ ...NEXT, 'AGENTS.md': CUSTOM }, (dir) => {
      const { status, out } = cli(dir, '.', '--yes');
      assert.strictEqual(status, 0, out);
      assert.doesNotMatch(out, LOADED);
      assert.doesNotMatch(out, FOLLOWS);
      assert.match(out, /AGENTS\.md sin las reglas del kernel/);
      const steps = out.slice(out.indexOf('Next steps'));
      assert.match(steps, /1\. AGENTS\.md has no kernel rules[\s\S]*AGENTS\.md\.clckernel-new[\s\S]*\n  2\. [\s\S]*\n  3\. Open your AI agent/);
    });
  });

  it('install: with the rules the output is the usual one', () => {
    for (const extra of [{}, { 'AGENTS.md': NEXT_FILE }]) {
      inProject({ ...NEXT, ...extra }, (dir) => {
        const { out } = cli(dir, '.', '--yes');
        assert.match(out, LOADED);
        assert.match(out, FOLLOWS);
        assert.doesNotMatch(out, /no kernel rules|sin las reglas/);
        assert.match(out, /• AGENTS\.md\n/);
      });
    }
  });

  it('install with the file excluded: no claim, and no step about a copy that does not exist', () => {
    inProject({ ...NEXT, 'AGENTS.md': CUSTOM, '.clckernel.yaml': 'update:\n  exclude: [AGENTS.md]\n' }, (dir) => {
      const { out } = cli(dir, '.', '--yes');
      assert.doesNotMatch(out, LOADED);
      assert.doesNotMatch(out, FOLLOWS);
      assert.doesNotMatch(out, /AGENTS\.md\.clckernel-new/);
    });
  });

  it('update --json carries agentsRules and the step', () => {
    inProject({ ...NEXT, 'AGENTS.md': CUSTOM }, (dir) => {
      const json = JSON.parse(cli(dir, 'update', '.', '--dry-run', '--json').stdout);
      assert.strictEqual(json.plan.agentsRules, 'missing');
      assert.ok(json.nextSteps.some((step) => step.includes(NEW)), JSON.stringify(json.nextSteps));
      write(dir, '# Law\nRULE #0\n');
      assert.strictEqual(JSON.parse(cli(dir, 'update', '.', '--dry-run', '--json').stdout).plan.agentsRules, 'present');
    });
  });
});

describe('doctor and an AGENTS.md without kernel rules', () => {
  const doctor = (dir) => {
    const lines = [];
    const { log } = console;
    console.log = (...args) => lines.push(args.join(' '));
    try {
      return { failures: runDoctor(dir), out: plain(lines.join('\n')) };
    } finally {
      console.log = log;
    }
  };

  it('warns without failing, and says how to get them', () => {
    inProject({ ...NEXT, 'AGENTS.md': CUSTOM }, (dir) => {
      install(dir);
      const { failures, out } = doctor(dir);
      assert.strictEqual(failures, 0);
      assert.match(out, /\[WARN\] AGENTS\.md has no kernel rules[^\n]*npx clckernel update[^\n]*AGENTS\.md\.clckernel-new/);
      const passed = out.split('[PASS]').length - 1;
      assert.ok(out.includes(`All ${passed} doctor checks passed. 1 warning.`), out);
      assert.strictEqual(cli(dir, 'doctor', '.').status, 0);
    });
  });

  it('does not count the warning among the failures', () => {
    inProject({ ...NEXT, 'AGENTS.md': CUSTOM }, (dir) => {
      install(dir);
      fs.rmSync(path.join(dir, 'docs'), { recursive: true });
      const { failures, out } = doctor(dir);
      assert.strictEqual(failures, 1);
      assert.match(out, / 1 issue\(s\) detected/);
    });
  });

  it('does not warn with the rules, or when the config excludes the file', () => {
    inProject(NEXT, (dir) => {
      install(dir);
      assert.doesNotMatch(doctor(dir).out, /WARN|warning/);
      write(dir, CUSTOM);
      write(dir, 'update:\n  exclude: [AGENTS.md]\n', '.clckernel.yaml');
      assert.doesNotMatch(doctor(dir).out, /WARN|warning/);
      write(dir, 'update: [\n', '.clckernel.yaml');
      assert.match(doctor(dir).out, /WARN/);
    });
  });
});
