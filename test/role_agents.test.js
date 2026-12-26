/**
 * sdds/role-agents and sdds/role-agents-multi: opt-in role agents
 * (clckernel-builder implements an approved SDD, clckernel-explorer searches
 * read-only) for every AI tool that reads project subagents: Claude Code,
 * Cursor, Gemini CLI, Codex, Copilot and OpenCode. One body per role in
 * templates/role-agents/<role>.md; scripts/build-role-agents.js renders each
 * tool's file into templates/role-agents/<tool>/. `update --add-agents
 * <tools|all>` installs them, the registry records the tools, and later
 * updates refresh them under the same protection as any kernel file. One
 * group per item of the TDD plan.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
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
const TEMPLATES = path.join(ROOT, 'templates', 'role-agents');
const REGISTRY = 'tools/.clckernel-managed.json';
const ANSI = /\x1b\[[0-9;]*m/g;
const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf-8');

// Where each tool reads project subagents (the spec's evidence table).
const TOOL_PATHS = {
  claude: ['.claude/agents/clckernel-builder.md', '.claude/agents/clckernel-explorer.md'],
  codex: ['.codex/agents/clckernel-builder.toml', '.codex/agents/clckernel-explorer.toml'],
  copilot: ['.github/agents/clckernel-builder.agent.md', '.github/agents/clckernel-explorer.agent.md'],
  cursor: ['.cursor/agents/clckernel-builder.md', '.cursor/agents/clckernel-explorer.md'],
  gemini: ['.gemini/agents/clckernel-builder.md', '.gemini/agents/clckernel-explorer.md'],
  opencode: ['.opencode/agents/clckernel-builder.md', '.opencode/agents/clckernel-explorer.md'],
};
const TOOLS = Object.keys(TOOL_PATHS).sort();
const ROLES = ['builder', 'explorer'];
const template = (tool, rel) => path.join(TEMPLATES, tool, path.posix.basename(rel));
const agentFile = (tool, role) => TOOL_PATHS[tool][ROLES.indexOf(role)];

// Header fields each tool documents for a subagent file. Unknown fields are not
// documented as ignored anywhere, so a typo or a field of another tool fails here.
const DOCUMENTED_FIELDS = {
  claude: ['name', 'description', 'tools', 'disallowedTools', 'model', 'permissionMode', 'maxTurns', 'skills',
    'mcpServers', 'hooks', 'memory', 'background', 'omitClaudeMd', 'effort', 'isolation', 'color', 'initialPrompt'],
  cursor: ['name', 'description', 'model', 'readonly', 'is_background'],
  gemini: ['name', 'description', 'kind', 'tools', 'model', 'temperature', 'max_turns', 'timeout_mins'],
  codex: ['name', 'description', 'developer_instructions', 'model', 'model_reasoning_effort', 'features'],
  copilot: ['name', 'description', 'target', 'tools', 'model', 'disable-model-invocation', 'user-invocable',
    'mcp-servers', 'metadata'],
  opencode: ['description', 'mode', 'model', 'temperature', 'top_p', 'prompt', 'permissions', 'steps', 'hidden',
    'disable', 'color'],
};
const REQUIRED_FIELDS = {
  claude: ['name', 'description', 'model', 'tools'],
  cursor: ['name', 'description'],
  gemini: ['name', 'description'],
  codex: ['name', 'description', 'developer_instructions'],
  copilot: ['description'],
  opencode: ['description', 'mode'],
};

const unquote = (value) => (/^["']/.test(value) ? JSON.parse(value.replace(/^'(.*)'$/, '"$1"')) : value);

/**
 * A Markdown file's frontmatter (the subset the templates use: `key: value`,
 * block lists of scalars or of mappings) and its body.
 */
function markdownAgent(text) {
  const m = /^---\n([\s\S]*?)\n---\n\n/.exec(text);
  assert.ok(m, 'the file opens with a --- frontmatter block and a blank line');
  const fields = {};
  let current = null;
  for (const line of m[1].split('\n')) {
    const kv = /^([A-Za-z_-]+):(?: (.*))?$/.exec(line);
    if (kv) {
      current = kv[1];
      assert.ok(!(current in fields), `duplicate field ${current}`);
      fields[current] = kv[2] === undefined ? [] : unquote(kv[2].trim());
      continue;
    }
    assert.ok(current && Array.isArray(fields[current]), `not a key: value line: ${line}`);
    const pair = /^ {2}- ([\w-]+): (.*)$/.exec(line);
    const scalar = /^ {2}- (.*)$/.exec(line);
    const nested = /^ {4}([\w-]+): (.*)$/.exec(line);
    if (pair) fields[current].push({ [pair[1]]: unquote(pair[2]) });
    else if (scalar) fields[current].push(unquote(scalar[1]));
    else if (nested) fields[current][fields[current].length - 1][nested[1]] = unquote(nested[2]);
    else assert.fail(`unexpected line: ${line}`);
  }
  return { fields, body: text.slice(m[0].length) };
}

/** The TOML subset of the Codex files: strings, booleans, ''' literals, [tables]. */
function tomlAgent(text) {
  const out = {};
  let table = out;
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === '') continue;
    const header = /^\[([\w.]+)\]$/.exec(line);
    if (header) {
      assert.ok(!(header[1] in out), `duplicate table ${header[1]}`);
      table = out[header[1]] = {};
      continue;
    }
    const kv = /^([\w-]+) = (.*)$/.exec(line);
    assert.ok(kv, `not a key = value line: ${line}`);
    assert.ok(!(kv[1] in table), `duplicate key ${kv[1]}`);
    if (kv[2] === "'''") {
      // A multi-line literal string: the newline right after ''' is trimmed.
      let j = i + 1;
      while (j < lines.length && !lines[j].endsWith("'''")) j++;
      assert.ok(j < lines.length, `unterminated ''' for ${kv[1]}`);
      table[kv[1]] = [...lines.slice(i + 1, j), lines[j].slice(0, -3)].join('\n');
      i = j;
    } else if (kv[2] === 'true' || kv[2] === 'false') {
      table[kv[1]] = kv[2] === 'true';
    } else {
      assert.match(kv[2], /^".*"$/, `${kv[1]}: a basic string`);
      table[kv[1]] = JSON.parse(kv[2]);
    }
  }
  return out;
}

/** { fields, body } of any tool's file. */
function parseAgent(tool, text) {
  if (tool !== 'codex') return markdownAgent(text);
  const { developer_instructions: body, ...rest } = tomlAgent(text);
  return { fields: { ...rest, developer_instructions: body }, body };
}
const toolList = (value) => value.split(',').map((t) => t.trim()).filter(Boolean);
const flowList = (value) => JSON.parse(value.replace(/'/g, '"'));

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
const exists = (dir, rel) => fs.existsSync(path.join(dir, rel));
const sameAsTemplate = (dir, tool, rel) => fs.readFileSync(path.join(dir, rel)).equals(fs.readFileSync(template(tool, rel)));

const PROJECT = {
  'skills/research/SKILL.md': '---\nname: research\ndescription: Researches a topic.\n---\n# Research\n\nHITL: the operator approves the brief.\n',
};

function installed(extra = {}) {
  const dir = createTmpProject({ ...PROJECT, ...extra });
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

// ── Item 1: one source per role, one rendered file per tool ─────────────────

describe('item 1: the source and the generator', () => {
  it('templates/claude-agents/ is gone: the bodies live in templates/role-agents/', () => {
    assert.ok(!fs.existsSync(path.join(ROOT, 'templates', 'claude-agents')));
    for (const role of ROLES) assert.ok(fs.existsSync(path.join(TEMPLATES, `${role}.md`)), role);
  });

  it('the bodies hold no frontmatter', () => {
    for (const role of ROLES) assert.doesNotMatch(fs.readFileSync(path.join(TEMPLATES, `${role}.md`), 'utf-8'), /^---/);
  });

  it('scripts/build-role-agents.js renders exactly the committed files (run it after editing a body)', () => {
    const { render } = require('../scripts/build-role-agents');
    const rendered = render();
    const expected = TOOLS.flatMap((tool) => TOOL_PATHS[tool].map((rel) => `${tool}/${path.posix.basename(rel)}`)).sort();
    assert.deepStrictEqual(Object.keys(rendered).sort(), expected);
    for (const [rel, content] of Object.entries(rendered)) {
      assert.strictEqual(fs.readFileSync(path.join(TEMPLATES, rel), 'utf-8'), content,
        `templates/role-agents/${rel} is stale: run \`node scripts/build-role-agents.js\``);
    }
    for (const tool of TOOLS) {
      assert.deepStrictEqual(fs.readdirSync(path.join(TEMPLATES, tool)).sort(),
        TOOL_PATHS[tool].map((rel) => path.posix.basename(rel)).sort(), `no extra files in templates/role-agents/${tool}/`);
    }
  });

  for (const tool of TOOLS) {
    for (const role of ROLES) {
      const rel = agentFile(tool, role);
      it(`${tool} ${role}: the shared body and only the fields ${tool} documents`, () => {
        const { fields, body } = parseAgent(tool, fs.readFileSync(template(tool, rel), 'utf-8'));
        assert.strictEqual(body, fs.readFileSync(path.join(TEMPLATES, `${role}.md`), 'utf-8'), 'the body is the shared one');
        assert.deepStrictEqual(Object.keys(fields).filter((k) => !DOCUMENTED_FIELDS[tool].includes(k)), [],
          `fields ${tool} does not document`);
        for (const key of REQUIRED_FIELDS[tool]) assert.ok(fields[key], `${tool} requires ${key}`);
        if ('name' in fields) assert.strictEqual(fields.name, `clckernel-${role}`);
        assert.ok(String(fields.description).startsWith(role === 'builder'
          ? 'Implements an approved clckernel SDD' : 'Read-only code search for clckernel work'), 'the same description');
      });
    }
  }

  it('the descriptions are the same for every tool', () => {
    for (const role of ROLES) {
      const texts = new Set(TOOLS.map((tool) => parseAgent(tool, fs.readFileSync(template(tool, agentFile(tool, role)), 'utf-8')).fields.description));
      assert.strictEqual(texts.size, 1, `${role}: ${[...texts].join(' | ')}`);
    }
  });

  it("codex: the body never contains ''' (it is a TOML multi-line literal string)", () => {
    for (const role of ROLES) assert.ok(!fs.readFileSync(path.join(TEMPLATES, `${role}.md`), 'utf-8').includes("'''"), role);
  });

  it('the builder works to the SDD contract and never edits any clckernel role agent file', () => {
    const text = fs.readFileSync(path.join(TEMPLATES, 'builder.md'), 'utf-8');
    for (const needle of ['## Allowed files', 'NEEDS_CONTEXT', 'BLOCKED', 'DONE', '--no-verify', 'tools/',
      '.agents/skills/clckernel_cli/', 'tools/.clckernel-managed.json']) {
      assert.ok(text.includes(needle), `the builder does not mention ${needle}`);
    }
    assert.match(text, /never commit/i);
    assert.match(text, /two failures/i);
    assert.match(text, /failing test/i);
    assert.ok(text.includes("the clckernel role agent files (`clckernel-builder` / `clckernel-explorer` under any tool's agents folder)"));
    assert.ok(!text.includes('.claude/agents/clckernel-*.md'), 'not only the Claude Code folder');
  });

  it('the explorer is read-only, cites path:line and keeps its handoff short', () => {
    const text = fs.readFileSync(path.join(TEMPLATES, 'explorer.md'), 'utf-8');
    assert.match(text, /never edit, create or delete files/);
    assert.ok(text.includes('path:line'));
    assert.match(text, /not found/i);
    assert.match(text, /2,000 tokens/);
  });

  it('package.json publishes templates/ and known-hashes covers every tool file at its project path', () => {
    const pkg = JSON.parse(read('package.json'));
    assert.ok(pkg.files.includes('templates'), JSON.stringify(pkg.files));
    const table = require('../src/known-hashes.json');
    for (const tool of TOOLS) {
      for (const rel of TOOL_PATHS[tool]) {
        assert.ok((table[rel] || []).includes(sha(fs.readFileSync(template(tool, rel)))),
          `${rel}: src/known-hashes.json is stale: run \`node scripts/build-known-hashes.js\``);
      }
    }
    const { consumerPath } = require('../scripts/build-known-hashes');
    assert.strictEqual(consumerPath('templates/claude-agents/clckernel-builder.md'), '.claude/agents/clckernel-builder.md',
      'the shipped history of the Claude Code templates still maps to .claude/agents/');
    assert.strictEqual(consumerPath('templates/role-agents/builder.md'), null, 'a body is not installed');
    assert.strictEqual(consumerPath('templates/role-agents/codex/clckernel-explorer.toml'), '.codex/agents/clckernel-explorer.toml');
  });
});

// ── Item 2: permissions per tool ────────────────────────────────────────────

describe('item 2: what each tool file allows', () => {
  const fieldsOf = (tool, role) => parseAgent(tool, fs.readFileSync(template(tool, agentFile(tool, role)), 'utf-8')).fields;

  it('claude: exactly the frontmatter shipped before (sonnet builder without Agent, haiku explorer read-only)', () => {
    const builder = fieldsOf('claude', 'builder');
    assert.deepStrictEqual(Object.keys(builder), ['name', 'description', 'model', 'tools']);
    assert.strictEqual(builder.model, 'sonnet');
    assert.deepStrictEqual(toolList(builder.tools), ['Read', 'Edit', 'Write', 'Glob', 'Grep', 'Bash']);
    const explorer = fieldsOf('claude', 'explorer');
    assert.deepStrictEqual(Object.keys(explorer), ['name', 'description', 'model', 'tools', 'omitClaudeMd']);
    assert.strictEqual(explorer.model, 'haiku');
    assert.deepStrictEqual(toolList(explorer.tools), ['Read', 'Glob', 'Grep']);
    assert.strictEqual(explorer.omitClaudeMd, 'true');
  });

  it('no other tool fixes a model by default (it inherits the main agent\'s)', () => {
    for (const tool of TOOLS.filter((t) => t !== 'claude')) {
      for (const role of ROLES) assert.ok(!('model' in fieldsOf(tool, role)), `${tool} ${role}`);
    }
  });

  it('cursor: the explorer is readonly; the builder has no such field', () => {
    assert.deepStrictEqual(fieldsOf('cursor', 'explorer'), { ...fieldsOf('cursor', 'explorer'), readonly: 'true' });
    assert.deepStrictEqual(Object.keys(fieldsOf('cursor', 'builder')), ['name', 'description']);
    assert.deepStrictEqual(Object.keys(fieldsOf('cursor', 'explorer')), ['name', 'description', 'readonly']);
  });

  it('gemini: the explorer gets only read_file and grep_search; the builder inherits the tools', () => {
    assert.deepStrictEqual(fieldsOf('gemini', 'explorer').tools, ['read_file', 'grep_search']);
    assert.deepStrictEqual(Object.keys(fieldsOf('gemini', 'builder')), ['name', 'description']);
  });

  it('codex: the explorer turns the shell tool off; the builder has no [features]', () => {
    assert.deepStrictEqual(fieldsOf('codex', 'explorer').features, { shell_tool: false });
    assert.ok(!('features' in fieldsOf('codex', 'builder')));
    const text = fs.readFileSync(template('codex', agentFile('codex', 'explorer')), 'utf-8');
    assert.ok(text.indexOf('[features]') > text.lastIndexOf("'''"), '[features] comes after the top-level keys');
  });

  it('copilot: builder read/edit/search/execute (no agent), explorer read/search', () => {
    assert.deepStrictEqual(flowList(fieldsOf('copilot', 'builder').tools), ['read', 'edit', 'search', 'execute']);
    assert.deepStrictEqual(flowList(fieldsOf('copilot', 'explorer').tools), ['read', 'search']);
  });

  it('opencode: subagents; the explorer denies edit and shell, the builder denies subagent', () => {
    const deny = (action) => ({ action, resource: '*', effect: 'deny' });
    for (const role of ROLES) assert.strictEqual(fieldsOf('opencode', role).mode, 'subagent');
    assert.deepStrictEqual(fieldsOf('opencode', 'explorer').permissions, [deny('edit'), deny('shell')]);
    assert.deepStrictEqual(fieldsOf('opencode', 'builder').permissions, [deny('subagent')]);
  });
});

// ── Item 3: update --add-agents <tools|all> ─────────────────────────────────

describe('item 3: update --add-agents <tools|all>', () => {
  it('cursor,codex writes only those files, byte for byte, and records ["codex", "cursor"]', () => {
    const dir = installed();
    try {
      const res = cli(['update', dir, '--add-agents', 'cursor,codex']);
      assert.strictEqual(res.status, 0, res.out);
      for (const tool of ['codex', 'cursor']) for (const rel of TOOL_PATHS[tool]) assert.ok(sameAsTemplate(dir, tool, rel), rel);
      for (const tool of ['claude', 'copilot', 'gemini', 'opencode']) {
        for (const rel of TOOL_PATHS[tool]) assert.ok(!exists(dir, rel), `${rel} was not requested`);
      }
      const registry = JSON.parse(fs.readFileSync(path.join(dir, REGISTRY), 'utf-8'));
      assert.deepStrictEqual(registry.roleAgents, ['codex', 'cursor']);
      assert.deepStrictEqual(readRegistry(dir).roleAgents, ['codex', 'cursor']);
      const files = registry.files.map((f) => f.path);
      for (const rel of [...TOOL_PATHS.codex, ...TOOL_PATHS.cursor]) assert.ok(files.includes(rel), `${rel} is registered with its hash`);
    } finally {
      teardown(dir);
    }
  });

  it('--add-agents=all writes the twelve files and records every tool', () => {
    const dir = installed();
    try {
      const res = cli(['update', dir, '--add-agents=all']);
      assert.strictEqual(res.status, 0, res.out);
      for (const tool of TOOLS) for (const rel of TOOL_PATHS[tool]) assert.ok(sameAsTemplate(dir, tool, rel), rel);
      assert.deepStrictEqual(readRegistry(dir).roleAgents, TOOLS);
    } finally {
      teardown(dir);
    }
  });

  it('a second --add-agents adds tools to the recorded ones', () => {
    const dir = installed();
    try {
      quietly(() => updateHarness(dir, { addAgents: ['gemini'] }));
      const result = quietly(() => updateHarness(dir, { addAgents: ['claude'] }));
      assert.deepStrictEqual(result.plan.roleAgents, ['claude', 'gemini']);
      assert.deepStrictEqual(readRegistry(dir).roleAgents, ['claude', 'gemini']);
    } finally {
      teardown(dir);
    }
  });

  it('an unknown tool, a missing value, a repeated flag or the flag outside update is rejected without writing', () => {
    const dir = installed();
    try {
      const before = tree(dir);
      for (const args of [
        ['update', dir, '--add-agents'],
        ['update', dir, '--add-agents', '--dry-run'],
        ['update', dir, '--add-agents='],
        ['update', dir, '--add-agents', 'vim'],
        ['update', dir, '--add-agents=claude,vim'],
        ['update', dir, '--add-agents', 'claude', '--add-agents', 'cursor'],
        [dir, '--yes', '--add-agents', 'claude'],
        ['audit', dir, '--add-agents', 'claude'],
        ['start', '--add-agents'],
      ]) {
        const res = cli(args);
        assert.strictEqual(res.status, 1, `${args.join(' ')}: ${res.out}`);
        assert.match(res.out, /Unknown input|agent command|unknown tool/, args.join(' '));
      }
      const res = cli(['update', dir, '--add-agents', 'vim', '--json']);
      assert.strictEqual(res.status, 1, res.out);
      assert.match(JSON.parse(res.stdout).error, /unknown tool\(s\) vim \(available: claude, codex, copilot, cursor, gemini, opencode, all\)/);
      assert.deepStrictEqual(tree(dir), before);
      assert.throws(() => updateHarness(dir, { addAgents: ['claude', 'emacs'] }), /unknown tool\(s\) emacs/);
      assert.deepStrictEqual(tree(dir), before);
    } finally {
      teardown(dir);
    }
  });

  it('a registry with roleAgents: true (installed before the list) is read as ["claude"]', () => {
    const dir = installed();
    try {
      quietly(() => updateHarness(dir, { addAgents: ['claude'] }));
      const registry = JSON.parse(fs.readFileSync(path.join(dir, REGISTRY), 'utf-8'));
      write(dir, REGISTRY, JSON.stringify({ ...registry, roleAgents: true }, null, 2) + '\n');
      assert.deepStrictEqual(readRegistry(dir).roleAgents, ['claude']);
      const result = quietly(() => updateHarness(dir));
      assert.deepStrictEqual(result.plan.roleAgents, ['claude']);
      assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(dir, REGISTRY), 'utf-8')).roleAgents, ['claude']);
    } finally {
      teardown(dir);
    }
  });

  it('a later update without the flag refreshes each recorded tool (a stale kernel copy is rewritten)', () => {
    const dir = installed();
    try {
      quietly(() => updateHarness(dir, { addAgents: ['opencode', 'claude'] }));
      const stale = '---\ndescription: old\nmode: subagent\n---\n\nold\n';
      const rel = TOOL_PATHS.opencode[0];
      write(dir, rel, stale);
      const registry = JSON.parse(fs.readFileSync(path.join(dir, REGISTRY), 'utf-8'));
      registry.files = registry.files.map((f) => (f.path === rel ? { ...f, sha256: sha(Buffer.from(stale)) } : f));
      write(dir, REGISTRY, JSON.stringify(registry, null, 2) + '\n');

      const result = quietly(() => updateHarness(dir));
      assert.ok(result.plan.written.includes(rel), JSON.stringify(result.plan.written));
      assert.ok(sameAsTemplate(dir, 'opencode', rel));
      assert.deepStrictEqual(result.plan.roleAgents, ['claude', 'opencode']);
      assert.deepStrictEqual(readRegistry(dir).roleAgents, ['claude', 'opencode']);
    } finally {
      teardown(dir);
    }
  });

  it('an edited agent is kept and the new version goes to .clckernel-new', () => {
    const dir = installed();
    try {
      quietly(() => updateHarness(dir, { addAgents: ['copilot'] }));
      const rel = TOOL_PATHS.copilot[1];
      const edited = `${fs.readFileSync(path.join(dir, rel), 'utf-8')}\nProject note.\n`;
      write(dir, rel, edited);
      const result = quietly(() => updateHarness(dir));
      assert.strictEqual(fs.readFileSync(path.join(dir, rel), 'utf-8'), edited);
      assert.ok(fs.readFileSync(path.join(dir, `${rel}.clckernel-new`)).equals(fs.readFileSync(template('copilot', rel))));
      assert.ok(result.plan.protected.some((p) => p.path === rel), JSON.stringify(result.plan.protected));
    } finally {
      teardown(dir);
    }
  });

  // A role agent the project deleted is its decision, as with a deleted IDE mirror:
  // a plain update does not write it back; --add-agents <tool> does.
  it('a deleted file is not recreated; the other one and the other tools are still refreshed', () => {
    const dir = installed();
    try {
      quietly(() => updateHarness(dir, { addAgents: ['claude', 'gemini'] }));
      fs.unlinkSync(path.join(dir, TOOL_PATHS.gemini[0]));
      const result = quietly(() => updateHarness(dir));
      assert.ok(!exists(dir, TOOL_PATHS.gemini[0]), 'the deleted builder stays deleted');
      assert.ok(exists(dir, TOOL_PATHS.gemini[1]));
      assert.deepStrictEqual(result.plan.roleAgentsSkipped, [TOOL_PATHS.gemini[0]]);
      assert.deepStrictEqual(result.plan.roleAgents, ['claude', 'gemini']);
      const res = cli(['update', dir, '--dry-run']);
      assert.match(res.out, /Role agents not present \(skipped; --add-agents <tool> brings them back\)[\s\S]*\.gemini\/agents\/clckernel-builder\.md/, res.out);
    } finally {
      teardown(dir);
    }
  });

  it('a tool with both files deleted leaves the registry; the others stay', () => {
    const dir = installed();
    try {
      quietly(() => updateHarness(dir, { addAgents: ['claude', 'cursor'] }));
      for (const rel of TOOL_PATHS.cursor) fs.unlinkSync(path.join(dir, rel));
      const result = quietly(() => updateHarness(dir));
      for (const rel of TOOL_PATHS.cursor) assert.ok(!exists(dir, rel), `${rel} stays deleted`);
      assert.deepStrictEqual(result.plan.roleAgents, ['claude']);
      assert.deepStrictEqual(readRegistry(dir).roleAgents, ['claude']);
      for (const rel of TOOL_PATHS.claude) fs.unlinkSync(path.join(dir, rel));
      quietly(() => updateHarness(dir));
      const registry = JSON.parse(fs.readFileSync(path.join(dir, REGISTRY), 'utf-8'));
      assert.ok(!('roleAgents' in registry), 'omitted when empty');
      assert.deepStrictEqual(readRegistry(dir).roleAgents, []);
    } finally {
      teardown(dir);
    }
  });

  it('--add-agents <tool> brings a deleted file back', () => {
    const dir = installed();
    try {
      quietly(() => updateHarness(dir, { addAgents: ['codex'] }));
      fs.unlinkSync(path.join(dir, TOOL_PATHS.codex[0]));
      const result = quietly(() => updateHarness(dir, { addAgents: ['codex'] }));
      assert.ok(sameAsTemplate(dir, 'codex', TOOL_PATHS.codex[0]));
      assert.deepStrictEqual(result.plan.roleAgentsSkipped, []);
    } finally {
      teardown(dir);
    }
  });

  it('a plain update never creates them and writes no roleAgents', () => {
    const dir = installed();
    try {
      const res = cli(['update', dir]);
      assert.strictEqual(res.status, 0, res.out);
      for (const tool of TOOLS) for (const rel of TOOL_PATHS[tool]) assert.ok(!exists(dir, rel), rel);
      assert.deepStrictEqual(readRegistry(dir).roleAgents, []);
      const registry = JSON.parse(fs.readFileSync(path.join(dir, REGISTRY), 'utf-8'));
      assert.ok(!('roleAgents' in registry), 'the field is only written once the agents are opted in');
    } finally {
      teardown(dir);
    }
  });

  it('--dry-run --add-agents writes nothing and plans the files', () => {
    const dir = installed();
    try {
      const before = tree(dir);
      const res = cli(['update', dir, '--add-agents', 'gemini,copilot', '--dry-run', '--json']);
      assert.strictEqual(res.status, 0, res.out);
      assert.deepStrictEqual(tree(dir), before);
      const out = JSON.parse(res.stdout);
      assert.deepStrictEqual(out.plan.roleAgents, ['copilot', 'gemini']);
      for (const rel of [...TOOL_PATHS.copilot, ...TOOL_PATHS.gemini]) assert.ok(out.plan.written.includes(rel), rel);
    } finally {
      teardown(dir);
    }
  });

  it('the help text documents --add-agents <tools|all> with an example', () => {
    const res = cli(['--help']);
    assert.match(res.out, /--add-agents <[^>]*\|all>\s+With update:/);
    assert.match(res.out, /clckernel update \. --add-agents cursor,codex/);
  });
});

// ── Item 4: agents.models in .clckernel.yaml ────────────────────────────────

describe('item 4: an optional model per tool (agents.models)', () => {
  const CONFIG = [
    'agents:',
    '  models:',
    '    cursor: { builder: fast-model-1, explorer: small-model-1 }',
    '    codex:',
    '      builder: code-model-2',
    '',
  ].join('\n');

  it('the file of a configured tool carries the model; the others do not', () => {
    const dir = installed({ '.clckernel.yaml': CONFIG });
    try {
      quietly(() => updateHarness(dir, { addAgents: ['cursor', 'codex', 'gemini'] }));
      const fields = (tool, role) => parseAgent(tool, fs.readFileSync(path.join(dir, agentFile(tool, role)), 'utf-8')).fields;
      assert.strictEqual(fields('cursor', 'builder').model, 'fast-model-1');
      assert.strictEqual(fields('cursor', 'explorer').model, 'small-model-1');
      assert.strictEqual(fields('cursor', 'explorer').readonly, 'true');
      assert.strictEqual(fields('codex', 'builder').model, 'code-model-2');
      assert.match(fs.readFileSync(path.join(dir, agentFile('codex', 'builder')), 'utf-8'), /^model = "code-model-2"$/m);
      assert.ok(!('model' in fields('codex', 'explorer')));
      assert.ok(sameAsTemplate(dir, 'codex', agentFile('codex', 'explorer')));
      for (const role of ROLES) assert.ok(sameAsTemplate(dir, 'gemini', agentFile('gemini', role)));
      // the body stays the shared one
      assert.strictEqual(parseAgent('cursor', fs.readFileSync(path.join(dir, agentFile('cursor', 'builder')), 'utf-8')).body,
        fs.readFileSync(path.join(TEMPLATES, 'builder.md'), 'utf-8'));
    } finally {
      teardown(dir);
    }
  });

  it('the registry records what was written: the next update with the same config leaves it unchanged', () => {
    const dir = installed({ '.clckernel.yaml': CONFIG });
    try {
      quietly(() => updateHarness(dir, { addAgents: ['cursor'] }));
      const result = quietly(() => updateHarness(dir));
      assert.deepStrictEqual(result.plan.protected, []);
      for (const rel of TOOL_PATHS.cursor) assert.ok(result.plan.unchanged.includes(rel), rel);
    } finally {
      teardown(dir);
    }
  });

  it('a changed or removed model rewrites the kernel copy (not treated as edited)', () => {
    const dir = installed({ '.clckernel.yaml': CONFIG });
    try {
      quietly(() => updateHarness(dir, { addAgents: ['cursor'] }));
      write(dir, '.clckernel.yaml', 'agents:\n  models:\n    cursor: { builder: fast-model-2 }\n');
      const result = quietly(() => updateHarness(dir));
      assert.deepStrictEqual(result.plan.protected, []);
      const fields = (role) => parseAgent('cursor', fs.readFileSync(path.join(dir, agentFile('cursor', role)), 'utf-8')).fields;
      assert.strictEqual(fields('builder').model, 'fast-model-2');
      assert.ok(sameAsTemplate(dir, 'cursor', agentFile('cursor', 'explorer')), 'no model: the shipped file');
    } finally {
      teardown(dir);
    }
  });

  it('a model id that is not a plain word is quoted, so the header stays valid', () => {
    const dir = installed({ '.clckernel.yaml': 'agents:\n  models:\n    opencode: { builder: "provider/model: v2" }\n' });
    try {
      quietly(() => updateHarness(dir, { addAgents: ['opencode'] }));
      const text = fs.readFileSync(path.join(dir, agentFile('opencode', 'builder')), 'utf-8');
      assert.match(text, /^model: "provider\/model: v2"$/m);
      assert.strictEqual(parseAgent('opencode', text).fields.model, 'provider/model: v2');
    } finally {
      teardown(dir);
    }
  });

  describe('the agents key in tools/_config.js and tools/_config.py', () => {
    const { validateConfig } = require('../tools/_config.js');
    const CASES = [
      {},
      { agents: { models: { cursor: { builder: 'a-1', explorer: 'b-2' }, opencode: { explorer: 'p/m' } } } },
      { agents: {} },
      { agents: { models: null } },
      { agents: { models: { claude: { builder: 'opus' } } } },
      { agents: { models: { vim: { builder: 'x' } } } },
      { agents: { models: { cursor: { reviewer: 'x' } } } },
      { agents: { models: { cursor: { builder: '' } } } },
      { agents: { models: { cursor: { builder: 3 } } } },
      { agents: { models: { cursor: { builder: 'a\nb' } } } },
      { agents: { models: { cursor: 'x' } } },
      { agents: { models: [] } },
      { agents: { roles: {} } },
      { agents: [] },
    ];
    const js = () => CASES.map((raw) => {
      try {
        const { config, warnings } = validateConfig(raw, '.clckernel.yaml');
        return { agents: config.agents, warnings: warnings.length };
      } catch (err) {
        return { error: err.key };
      }
    });

    it('defaults to no models; valid models are kept; the rest throws with the key', () => {
      const out = js();
      assert.deepStrictEqual(out[0], { agents: { models: {} }, warnings: 0 });
      assert.deepStrictEqual(out[1].agents.models, { cursor: { builder: 'a-1', explorer: 'b-2' }, opencode: { explorer: 'p/m' } });
      assert.deepStrictEqual(out[2], { agents: { models: {} }, warnings: 0 });
      assert.deepStrictEqual(out.slice(4).map((o) => o.error), [
        'agents.models.claude', 'agents.models.vim', 'agents.models.cursor.reviewer', 'agents.models.cursor.builder',
        'agents.models.cursor.builder', 'agents.models.cursor.builder', 'agents.models.cursor', 'agents.models',
        'agents.roles', 'agents',
      ]);
    });

    it('the Python twin returns the same config and error keys', () => {
      const res = spawnSync('python3', ['-c', [
        'import json, sys',
        `sys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'tools'))})`,
        'import _config',
        'out = []',
        'for raw in json.loads(sys.argv[1]):',
        '    try:',
        '        config, warnings = _config.validate_config(raw, ".clckernel.yaml")',
        '        out.append({"agents": config["agents"], "warnings": len(warnings)})',
        '    except _config.ConfigError as err:',
        '        out.append({"error": err.key})',
        'print(json.dumps(out))',
      ].join('\n'), JSON.stringify(CASES)], { encoding: 'utf-8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
      assert.strictEqual(res.status, 0, res.stderr);
      assert.deepStrictEqual(JSON.parse(res.stdout), js());
    });
  });
});

// ── Item 5: the plan and the JSON ───────────────────────────────────────────

describe('item 5: roleAgents in the plan, the JSON and the next steps', () => {
  const { planLines, nextStepsLines, updateNextSteps } = require('../src/ui');
  const plain = (lines) => lines.join('\n').replace(ANSI, '');
  const base = { written: [], unchanged: [], protected: [], moved: [], removed: [], gitignore: [], gitConfig: [] };

  it('plan.roleAgents is the installed list, in --json', () => {
    const dir = installed();
    try {
      const before = JSON.parse(cli(['update', dir, '--dry-run', '--json']).stdout);
      assert.strictEqual(before.contract, 'clckernel.update-plan/v1');
      assert.deepStrictEqual(before.plan.roleAgents, []);
      assert.deepStrictEqual(before.plan.roleAgentsSkipped, []);
      assert.deepStrictEqual(JSON.parse(cli(['update', dir, '--add-agents', 'claude', '--json']).stdout).plan.roleAgents, ['claude']);
      assert.deepStrictEqual(JSON.parse(cli(['update', dir, '--dry-run', '--json']).stdout).plan.roleAgents, ['claude']);
    } finally {
      teardown(dir);
    }
  });

  it('the text plan shows the command for the tools not installed, and nothing once all are', () => {
    const none = plain(planLines({ ...base, roleAgents: [] }));
    assert.match(none, /Available[^\n]*role agents/i);
    assert.match(none, /npx clckernel update --add-agents <claude,codex,copilot,cursor,gemini,opencode\|all>/);
    const some = plain(planLines({ ...base, roleAgents: ['claude', 'cursor'] }));
    assert.match(some, /npx clckernel update --add-agents <codex,copilot,gemini,opencode>/);
    assert.doesNotMatch(plain(planLines({ ...base, roleAgents: TOOLS })), /--add-agents/);
  });

  it('a plain update prints the Available line; its next steps stay empty', () => {
    const dir = installed();
    try {
      const res = cli(['update', dir]);
      assert.strictEqual(res.status, 0, res.out);
      assert.match(res.out, /npx clckernel update --add-agents </);
      assert.deepStrictEqual(updateNextSteps({ protected: [], available: [], whatsNew: [], roleAgents: [] }), []);
    } finally {
      teardown(dir);
    }
  });

  it('the install next steps offer the tools not installed, and stop once all are', () => {
    const hook = { file: '.githooks/pre-commit', active: true };
    const offer = plain(nextStepsLines(hook, { written: [], unchanged: [], roleAgents: [] }));
    assert.match(offer, /npx clckernel update --add-agents <claude,codex,copilot,cursor,gemini,opencode\|all>/);
    assert.match(plain(nextStepsLines(hook, { written: [], unchanged: [], roleAgents: ['claude'] })),
      /--add-agents <codex,copilot,cursor,gemini,opencode>/);
    assert.doesNotMatch(plain(nextStepsLines(hook, { written: [], unchanged: [], roleAgents: TOOLS })), /--add-agents/);
  });

  it('a fresh install does not bring them and offers them in its next steps', () => {
    const dir = createTmpProject(PROJECT);
    try {
      git(dir, 'init', '-q');
      const res = cli([dir, '--yes']);
      assert.strictEqual(res.status, 0, res.out);
      for (const tool of TOOLS) for (const rel of TOOL_PATHS[tool]) assert.ok(!exists(dir, rel), rel);
      const steps = res.out.slice(res.out.indexOf('Next steps'));
      assert.match(steps, /npx clckernel update --add-agents </);
    } finally {
      teardown(dir);
    }
  });
});

// ── Item 6: playbooks and docs ──────────────────────────────────────────────

describe('item 6: playbooks and docs', () => {
  const SKILL = '.agents/skills/clckernel_cli/reference';

  for (const name of ['feature.md', 'fix.md']) {
    it(`${name}: a tool -> file table, delegation by name when the running tool has its file, verification`, () => {
      const text = read(`${SKILL}/${name}`);
      assert.ok(text.includes('## Allowed files'), 'asks for ## Allowed files');
      assert.ok(text.includes('## Do not load'), 'asks for ## Do not load');
      for (const tool of TOOLS) {
        assert.ok(text.includes(`\`${TOOL_PATHS[tool][0]}\``), `the table names ${TOOL_PATHS[tool][0]}`);
      }
      assert.doesNotMatch(text, /If you are Claude Code/);
      assert.doesNotMatch(text, /Claude Code only/);
      assert.match(text, /If the tool running this playbook has its `clckernel-builder` file installed/);
      assert.match(text, /If the tool running this playbook has its `clckernel-explorer` file installed/);
      assert.match(text, /by name \(`clckernel-builder`\)/);
      assert.match(text, /otherwise[^\n]*implement the approved SDD yourself/i);
      assert.match(text, /path of the approved SDD/i);
      assert.match(text, /run the tests and read the diff/i);
      assert.match(text, /BLOCKED/);
      assert.match(text, /NEEDS_CONTEXT/);
      assert.match(text, /two failures/i);
      assert.match(text, /closing report/i);
      assert.match(text, /HIT|Human/);
    });
  }

  it('update.md: the tools list, what each file guarantees, roleAgents and the stop', () => {
    const text = read(`${SKILL}/update.md`);
    assert.match(text, /--add-agents <claude,codex,copilot,cursor,gemini,opencode\|all>/);
    for (const tool of TOOLS) assert.ok(text.includes(TOOL_PATHS[tool][0].replace(/clckernel-builder.*$/, '')), tool);
    assert.match(text, /roleAgents/);
    assert.match(text, /read-only only by instruction/i);
    assert.match(text, /main agent's model/);
    assert.match(text, /agents\.models/);
    assert.match(text, /STOP/);
  });

  it('AGENTS.md documents the update flag with its tools', () => {
    // inside a Markdown table the pipe is escaped, as in <a,b\\|all>
    assert.match(read('AGENTS.md'), /\[--add-agents <tools\\?\|all>\]/);
  });

  const DOCS = [
    ['README.md', { notMeasured: /does not measure/, mainModel: /main agent's model/, codex: /read-only only by instruction/i, cursor: /not verified/ }],
    ['README.es.md', { notMeasured: /no (lo )?mide/, mainModel: /modelo del agente principal/, codex: /solo lectura solo por instrucción/i, cursor: /no (está )?verificado/ }],
    ['website/src/pages/docs.astro', { notMeasured: /does not measure/, mainModel: /main agent's model/, codex: /read-only only by instruction/i, cursor: /not verified/ }],
    ['website/src/pages/es/docs.astro', { notMeasured: /no (lo )?mide/, mainModel: /modelo del agente principal/, codex: /solo lectura solo por instrucción/i, cursor: /no (está )?verificado/ }],
  ];
  for (const [doc, facts] of DOCS) {
    it(`${doc}: --add-agents <tools|all>, each tool's folder, honest about models, Codex and Cursor`, () => {
      const text = read(doc);
      assert.ok(text.includes('--add-agents'), 'documents --add-agents');
      assert.ok(text.includes('## Allowed files'), 'documents the SDD contract section');
      for (const tool of TOOLS) assert.ok(text.includes(TOOL_PATHS[tool][0].replace(/clckernel-builder.*$/, '')), `names ${tool}'s folder`);
      assert.ok(text.includes('agents.models') || text.includes('agents:'), 'documents agents.models');
      for (const [fact, re] of Object.entries(facts)) assert.match(text, re, fact);
      assert.ok(text.includes('.claude/agents/') && text.includes('.cursor/agents/'), 'the Cursor precedence note');
      const lines = text.split('\n').filter((line) => /--add-agents|clckernel-builder|role agents|agentes por rol/i.test(line));
      assert.deepStrictEqual(lines.filter((line) => /\d\s?%/.test(line)), [], 'no percentages next to the role agents');
    });
  }
});
