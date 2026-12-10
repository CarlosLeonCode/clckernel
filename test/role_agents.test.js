/**
 * sdds/role-agents: opt-in Claude Code role agents. `update --add-agents`
 * installs .claude/agents/clckernel-builder.md (implements an approved SDD on
 * a cheaper model) and clckernel-explorer.md (read-only search), records
 * roleAgents in the registry and refreshes them on later updates under the
 * same protection as any kernel file. The playbooks delegate to them only
 * when the running agent is Claude Code and the file exists. One group per
 * item of the TDD plan.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { createTmpProject, teardown, git } = require('./helpers');
const { autoDetectStack } = require('../src/detector');
const { generateHarness } = require('../src/generator');
const { readRegistry } = require('../src/io');
const { updateHarness } = require('../src/updater');

const ROOT = path.resolve(__dirname, '..');
const CLI = path.join(ROOT, 'bin', 'cli.js');
const TEMPLATES = path.join(ROOT, 'templates', 'claude-agents');
const AGENT_FILES = ['clckernel-builder.md', 'clckernel-explorer.md'];
const AGENT_PATHS = AGENT_FILES.map((f) => `.claude/agents/${f}`);
const REGISTRY = 'tools/.clckernel-managed.json';
const ANSI = /\x1b\[[0-9;]*m/g;
const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf-8');

// Frontmatter fields Claude Code documents for subagents (code.claude.com/docs/en/sub-agents).
// Unknown fields are ignored silently, so a typo must fail here.
const DOCUMENTED_FIELDS = [
  'name', 'description', 'tools', 'disallowedTools', 'model', 'permissionMode', 'maxTurns', 'skills',
  'mcpServers', 'hooks', 'memory', 'background', 'omitClaudeMd', 'effort', 'isolation', 'color', 'initialPrompt',
];

/** `key: value` pairs of a Markdown frontmatter (the subset the templates use). */
function frontmatter(text) {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  assert.ok(m, 'the file opens with a --- frontmatter block');
  const fields = {};
  for (const line of m[1].split('\n')) {
    const kv = /^([A-Za-z]+):\s*(.*)$/.exec(line);
    assert.ok(kv, `not a key: value line: ${line}`);
    fields[kv[1]] = kv[2].trim();
  }
  return fields;
}
const toolList = (value) => value.split(',').map((t) => t.trim()).filter(Boolean);

const quietly = (fn) => {
  const { log, warn } = console;
  console.log = () => {};
  console.warn = () => {};
  try {
    return fn();
  } finally {
    console.log = log;
    console.warn = warn;
  }
};
const cli = (args) => {
  const res = spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: 'utf-8', env: { ...process.env, CI: '1' } });
  return { status: res.status, stdout: res.stdout, out: `${res.stdout}${res.stderr}`.replace(ANSI, '') };
};
const write = (dir, rel, content) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), content);
};

const PROJECT = {
  'skills/research/SKILL.md': '---\nname: research\ndescription: Researches a topic.\n---\n# Research\n\nHITL: the operator approves the brief.\n',
};

function installed() {
  const dir = createTmpProject(PROJECT);
  git(dir, 'init', '-q');
  quietly(() => generateHarness(dir, autoDetectStack(dir)));
  return dir;
}

/** Every path under dir except .git, with its content hash. */
function tree(dir) {
  const out = [];
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (entry.name === '.git') continue;
      const full = path.join(current, entry.name);
      const stat = fs.lstatSync(full);
      out.push(`${path.relative(dir, full)}:${stat.isDirectory() ? 'dir' : sha(stat.isSymbolicLink() ? fs.readlinkSync(full) : fs.readFileSync(full))}`);
      if (entry.isDirectory()) walk(full);
    }
  };
  walk(dir);
  return out.sort();
}

// ── Item 1: the templates ───────────────────────────────────────────────────

describe('item 1: the role agent templates', () => {
  for (const file of AGENT_FILES) {
    it(`${file}: valid frontmatter with only documented fields and the clckernel- prefix`, () => {
      const fields = frontmatter(fs.readFileSync(path.join(TEMPLATES, file), 'utf-8'));
      for (const key of ['name', 'description', 'model', 'tools']) assert.ok(fields[key], `${file} lacks ${key}`);
      assert.deepStrictEqual(Object.keys(fields).filter((k) => !DOCUMENTED_FIELDS.includes(k)), []);
      assert.strictEqual(fields.name, file.replace(/\.md$/, ''));
      assert.match(fields.name, /^clckernel-/);
      assert.match(fields.model, /^(sonnet|opus|haiku|inherit|claude-[\w.-]+)$/);
    });
  }

  it('the builder runs on sonnet, cannot spawn agents and works to the SDD contract', () => {
    const text = fs.readFileSync(path.join(TEMPLATES, 'clckernel-builder.md'), 'utf-8');
    const fields = frontmatter(text);
    assert.strictEqual(fields.model, 'sonnet');
    assert.deepStrictEqual(toolList(fields.tools), ['Read', 'Edit', 'Write', 'Glob', 'Grep', 'Bash']);
    assert.ok(!toolList(fields.tools).includes('Agent'));
    for (const needle of ['## Allowed files', 'NEEDS_CONTEXT', 'BLOCKED', 'DONE', '--no-verify', 'tools/',
      '.agents/skills/clckernel_cli/', 'tools/.clckernel-managed.json']) {
      assert.ok(text.includes(needle), `the builder does not mention ${needle}`);
    }
    assert.match(text, /never commit/i);
    assert.match(text, /two failures/i);
    assert.match(text, /failing test/i);
  });

  it('the explorer runs on haiku, read-only, without CLAUDE.md, and cites path:line', () => {
    const text = fs.readFileSync(path.join(TEMPLATES, 'clckernel-explorer.md'), 'utf-8');
    const fields = frontmatter(text);
    assert.strictEqual(fields.model, 'haiku');
    assert.deepStrictEqual(toolList(fields.tools), ['Read', 'Glob', 'Grep']);
    for (const tool of ['Edit', 'Write', 'Bash', 'Agent']) assert.ok(!toolList(fields.tools).includes(tool), tool);
    assert.strictEqual(fields.omitClaudeMd, 'true');
    assert.ok(text.includes('path:line'));
    assert.match(text, /not found/i);
    assert.match(text, /2,000 tokens/);
  });

  it('package.json publishes templates/ and known-hashes covers the templates at their project path', () => {
    const pkg = JSON.parse(read('package.json'));
    assert.ok(pkg.files.includes('templates'), JSON.stringify(pkg.files));
    const table = require('../src/known-hashes.json');
    for (const file of AGENT_FILES) {
      const bytes = fs.readFileSync(path.join(TEMPLATES, file));
      assert.ok((table[`.claude/agents/${file}`] || []).includes(sha(bytes)),
        'src/known-hashes.json is stale: run `node scripts/build-known-hashes.js`');
    }
  });
});

// ── Item 2: update --add-agents ─────────────────────────────────────────────

describe('item 2: update --add-agents', () => {
  it('writes both agents, byte for byte, and records roleAgents: true', () => {
    const dir = installed();
    try {
      const res = cli(['update', dir, '--add-agents']);
      assert.strictEqual(res.status, 0, res.out);
      for (const file of AGENT_FILES) {
        assert.ok(fs.readFileSync(path.join(dir, '.claude', 'agents', file)).equals(fs.readFileSync(path.join(TEMPLATES, file))), file);
      }
      const registry = JSON.parse(fs.readFileSync(path.join(dir, REGISTRY), 'utf-8'));
      assert.strictEqual(registry.roleAgents, true);
      assert.strictEqual(readRegistry(dir).roleAgents, true);
      const files = registry.files.map((f) => f.path);
      for (const rel of AGENT_PATHS) assert.ok(files.includes(rel), `${rel} is registered with its hash`);
    } finally {
      teardown(dir);
    }
  });

  it('a later update without the flag refreshes them (a stale kernel copy is rewritten)', () => {
    const dir = installed();
    try {
      quietly(() => updateHarness(dir, { addAgents: true }));
      const stale = '---\nname: clckernel-builder\ndescription: old\n---\nold\n';
      write(dir, AGENT_PATHS[0], stale);
      const registry = JSON.parse(fs.readFileSync(path.join(dir, REGISTRY), 'utf-8'));
      registry.files = registry.files.map((f) => (f.path === AGENT_PATHS[0] ? { ...f, sha256: sha(Buffer.from(stale)) } : f));
      write(dir, REGISTRY, JSON.stringify(registry, null, 2) + '\n');

      const result = quietly(() => updateHarness(dir));
      assert.ok(result.plan.written.includes(AGENT_PATHS[0]), JSON.stringify(result.plan.written));
      assert.ok(fs.readFileSync(path.join(dir, AGENT_PATHS[0])).equals(fs.readFileSync(path.join(TEMPLATES, AGENT_FILES[0]))));
      assert.strictEqual(result.plan.roleAgents, 'installed');
      assert.strictEqual(readRegistry(dir).roleAgents, true);
    } finally {
      teardown(dir);
    }
  });

  it('an edited agent is kept and the new version goes to .clckernel-new', () => {
    const dir = installed();
    try {
      quietly(() => updateHarness(dir, { addAgents: true }));
      const edited = `${fs.readFileSync(path.join(dir, AGENT_PATHS[1]), 'utf-8')}\nProject note.\n`;
      write(dir, AGENT_PATHS[1], edited);
      const result = quietly(() => updateHarness(dir));
      assert.strictEqual(fs.readFileSync(path.join(dir, AGENT_PATHS[1]), 'utf-8'), edited);
      assert.ok(fs.readFileSync(path.join(dir, `${AGENT_PATHS[1]}.clckernel-new`)).equals(fs.readFileSync(path.join(TEMPLATES, AGENT_FILES[1]))));
      assert.ok(result.plan.protected.some((p) => p.path === AGENT_PATHS[1]), JSON.stringify(result.plan.protected));
    } finally {
      teardown(dir);
    }
  });

  // A role agent the project deleted is its decision, as with a deleted IDE mirror:
  // a plain update does not write it back; --add-agents does.
  it('an agent the project deleted is not recreated; the other is still refreshed', () => {
    const dir = installed();
    try {
      quietly(() => updateHarness(dir, { addAgents: true }));
      fs.unlinkSync(path.join(dir, AGENT_PATHS[0]));
      const result = quietly(() => updateHarness(dir));
      assert.ok(!fs.existsSync(path.join(dir, AGENT_PATHS[0])), 'the deleted builder stays deleted');
      assert.ok(fs.existsSync(path.join(dir, AGENT_PATHS[1])));
      assert.deepStrictEqual(result.plan.roleAgentsSkipped, [AGENT_PATHS[0]]);
      assert.strictEqual(result.plan.roleAgents, 'installed');
      assert.strictEqual(readRegistry(dir).roleAgents, true);
      const res = cli(['update', dir, '--dry-run']);
      assert.match(res.out, /Role agents not present \(skipped; --add-agents brings them back\)[\s\S]*clckernel-builder\.md/, res.out);
    } finally {
      teardown(dir);
    }
  });

  it('with both agents deleted the project has opted out: available again, no roleAgents in the registry', () => {
    const dir = installed();
    try {
      quietly(() => updateHarness(dir, { addAgents: true }));
      for (const rel of AGENT_PATHS) fs.unlinkSync(path.join(dir, rel));
      const result = quietly(() => updateHarness(dir));
      for (const rel of AGENT_PATHS) assert.ok(!fs.existsSync(path.join(dir, rel)), `${rel} stays deleted`);
      assert.strictEqual(result.plan.roleAgents, 'available');
      assert.notStrictEqual(readRegistry(dir).roleAgents, true);
    } finally {
      teardown(dir);
    }
  });

  it('--add-agents brings a deleted agent back', () => {
    const dir = installed();
    try {
      quietly(() => updateHarness(dir, { addAgents: true }));
      fs.unlinkSync(path.join(dir, AGENT_PATHS[0]));
      const result = quietly(() => updateHarness(dir, { addAgents: true }));
      assert.ok(fs.readFileSync(path.join(dir, AGENT_PATHS[0])).equals(fs.readFileSync(path.join(TEMPLATES, AGENT_FILES[0]))));
      assert.deepStrictEqual(result.plan.roleAgentsSkipped, []);
    } finally {
      teardown(dir);
    }
  });

  it('a plain update never creates them', () => {
    const dir = installed();
    try {
      const res = cli(['update', dir]);
      assert.strictEqual(res.status, 0, res.out);
      assert.ok(!fs.existsSync(path.join(dir, '.claude', 'agents')));
      assert.notStrictEqual(readRegistry(dir).roleAgents, true);
      const registry = JSON.parse(fs.readFileSync(path.join(dir, REGISTRY), 'utf-8'));
      assert.ok(!('roleAgents' in registry), 'the field is only written once the agents are opted in');
    } finally {
      teardown(dir);
    }
  });

  it('--dry-run --add-agents writes nothing and plans both files', () => {
    const dir = installed();
    try {
      const before = tree(dir);
      const res = cli(['update', dir, '--add-agents', '--dry-run', '--json']);
      assert.strictEqual(res.status, 0, res.out);
      assert.deepStrictEqual(tree(dir), before);
      const out = JSON.parse(res.stdout);
      assert.strictEqual(out.plan.roleAgents, 'installed');
      for (const rel of AGENT_PATHS) assert.ok(out.plan.written.includes(rel), rel);
    } finally {
      teardown(dir);
    }
  });

  it('--add-agents twice, or outside update, is rejected without writing', () => {
    const dir = installed();
    try {
      const before = tree(dir);
      for (const args of [
        ['update', dir, '--add-agents', '--add-agents'],
        ['update', dir, '--add-agents=yes'],
        [dir, '--yes', '--add-agents'],
        ['audit', dir, '--add-agents'],
        ['start', '--add-agents'],
      ]) {
        const res = cli(args);
        assert.strictEqual(res.status, 1, `${args.join(' ')}: ${res.out}`);
        assert.match(res.out, /Unknown input|agent command/, args.join(' '));
      }
      assert.deepStrictEqual(tree(dir), before);
    } finally {
      teardown(dir);
    }
  });

  it('the help text documents --add-agents with an example', () => {
    const res = cli(['--help']);
    assert.match(res.out, /--add-agents\s+With update:/);
    assert.match(res.out, /clckernel update \. --add-agents/);
  });
});

// ── Item 3: the plan and the JSON ───────────────────────────────────────────

describe('item 3: roleAgents in the plan, the JSON and the next steps', () => {
  const { planLines, nextStepsLines, updateNextSteps } = require('../src/ui');
  const plain = (lines) => lines.join('\n').replace(ANSI, '');

  it('roleAgents is available before and installed after, in the --json plan', () => {
    const dir = installed();
    try {
      const before = JSON.parse(cli(['update', dir, '--dry-run', '--json']).stdout);
      assert.strictEqual(before.plan.roleAgents, 'available');
      assert.strictEqual(JSON.parse(cli(['update', dir, '--add-agents', '--json']).stdout).plan.roleAgents, 'installed');
      assert.strictEqual(JSON.parse(cli(['update', dir, '--dry-run', '--json']).stdout).plan.roleAgents, 'installed');
    } finally {
      teardown(dir);
    }
  });

  it('the text plan shows them under "Available" with the command, only while not installed', () => {
    const base = { written: [], unchanged: [], protected: [], moved: [], removed: [], gitignore: [], gitConfig: [] };
    const available = plain(planLines({ ...base, roleAgents: 'available' }));
    assert.match(available, /Available[^\n]*role agents/i);
    assert.match(available, /npx clckernel update --add-agents/);
    assert.doesNotMatch(plain(planLines({ ...base, roleAgents: 'installed' })), /--add-agents/);
  });

  it('a plain update prints the Available line; its next steps stay empty', () => {
    const dir = installed();
    try {
      const res = cli(['update', dir]);
      assert.strictEqual(res.status, 0, res.out);
      assert.match(res.out, /npx clckernel update --add-agents/);
      assert.deepStrictEqual(updateNextSteps({ protected: [], available: [], whatsNew: [], roleAgents: 'available' }), []);
    } finally {
      teardown(dir);
    }
  });

  it('the install next steps offer them (Claude Code only), and stop once installed', () => {
    const hook = { file: '.githooks/pre-commit', active: true };
    const offer = plain(nextStepsLines(hook, { written: [], unchanged: [], roleAgents: 'available' }));
    assert.match(offer, /Claude Code/);
    assert.match(offer, /npx clckernel update --add-agents/);
    assert.doesNotMatch(plain(nextStepsLines(hook, { written: [], unchanged: [], roleAgents: 'installed' })), /--add-agents/);
  });

  it('a fresh install does not bring them and offers them in its next steps', () => {
    const dir = createTmpProject(PROJECT);
    try {
      git(dir, 'init', '-q');
      const res = cli([dir, '--yes']);
      assert.strictEqual(res.status, 0, res.out);
      assert.ok(!fs.existsSync(path.join(dir, '.claude', 'agents')));
      const steps = res.out.slice(res.out.indexOf('Next steps'));
      assert.match(steps, /npx clckernel update --add-agents/);
    } finally {
      teardown(dir);
    }
  });
});

// ── Item 5: playbooks and docs ──────────────────────────────────────────────

describe('item 5: playbooks and docs', () => {
  const SKILL = '.agents/skills/clckernel_cli/reference';

  for (const name of ['feature.md', 'fix.md']) {
    it(`${name}: the SDD contract sections, Claude-Code-only delegation, verification and the closing report`, () => {
      const text = read(`${SKILL}/${name}`);
      assert.ok(text.includes('## Allowed files'), 'asks for ## Allowed files');
      assert.ok(text.includes('## Do not load'), 'asks for ## Do not load');
      assert.ok(text.includes('.claude/agents/clckernel-builder.md'));
      assert.ok(text.includes('clckernel-explorer'));
      // Only Claude Code can dispatch the agents; any other agent keeps the loop.
      assert.match(text, /If you are Claude Code and `\.claude\/agents\/clckernel-builder\.md` exists/);
      assert.match(text, /If you are Claude Code and `\.claude\/agents\/clckernel-explorer\.md` exists/);
      assert.match(text, /any other agent implements the approved SDD itself/i);
      assert.match(text, /path of the approved SDD/i);
      assert.match(text, /run the tests and read the diff/i);
      assert.match(text, /BLOCKED/);
      assert.match(text, /NEEDS_CONTEXT/);
      assert.match(text, /two failures/i);
      assert.match(text, /closing report/i);
      assert.match(text, /HIT|Human/);
    });
  }

  it('update.md mentions --add-agents, what it changes, the Claude Code limit and stops', () => {
    const text = read(`${SKILL}/update.md`);
    assert.ok(text.includes('--add-agents'));
    assert.ok(text.includes('.claude/agents/'));
    assert.match(text, /only Claude Code/i);
    assert.match(text, /roleAgents/);
    assert.match(text, /STOP/);
  });

  const DOCS = [
    ['README.md', /does not measure/],
    ['README.es.md', /no (lo )?mide/],
    ['website/src/pages/docs.astro', /does not measure/],
    ['website/src/pages/es/docs.astro', /no (lo )?mide/],
  ];
  for (const [doc, notMeasured] of DOCS) {
    it(`${doc}: --add-agents, Claude Code only, honest about cost`, () => {
      const text = read(doc);
      assert.ok(text.includes('--add-agents'), 'documents --add-agents');
      assert.ok(text.includes('## Allowed files'), 'documents the SDD contract section');
      assert.match(text, notMeasured);
      const lines = text.split('\n').filter((line) => /--add-agents|clckernel-builder|role agents|agentes por rol/i.test(line));
      assert.deepStrictEqual(lines.filter((line) => /\d\s?%/.test(line)), [], 'no percentages next to the role agents');
    });
  }
});
