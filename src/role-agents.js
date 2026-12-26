/**
 * CLC Kernel - role agents (clckernel-builder, clckernel-explorer) for each
 * AI tool that reads project subagents. One body per role lives in
 * templates/role-agents/<role>.md; this module wraps it in the header each
 * tool documents. scripts/build-role-agents.js writes the rendered files to
 * templates/role-agents/<tool>/ (committed: install copies them and
 * src/known-hashes.json records them); a project that sets
 * agents.models.<tool> in .clckernel.yaml gets the file rendered with that model.
 */
const fs = require('fs');
const path = require('path');

const TEMPLATES_DIR = path.join(__dirname, '..', 'templates', 'role-agents');

const ROLES = ['builder', 'explorer'];

/** Same text for every tool. */
const DESCRIPTIONS = {
  builder: 'Implements an approved clckernel SDD, given its path, with TDD, touching only the files under its "## Allowed files" section. Use it for the Green phase of `clckernel feature` and `clckernel fix` once the user approved the SDD.',
  explorer: 'Read-only code search for clckernel work. Finds where something is defined or used across many files and returns a short handoff with path:line citations. Use it in the Research step when the answer needs a wide search.',
};

/** A YAML scalar: plain when safe, else double-quoted (JSON is valid YAML). */
const yamlScalar = (value) => (/^[A-Za-z0-9][\w.\/@+-]*$/.test(value) ? value : JSON.stringify(value));

/** Markdown file with a YAML frontmatter made of the given lines. */
const markdown = (lines, body) => `---\n${lines.join('\n')}\n---\n\n${body}`;

const modelLine = (model) => (model ? [`model: ${yamlScalar(model)}`] : []);

/**
 * Each tool: the project folder, the file suffix and the renderer. Only the
 * fields the tool documents; a model only when the project configured one
 * (Claude keeps its stable aliases).
 */
const TOOLS = {
  claude: {
    dir: '.claude/agents',
    suffix: '.md',
    render: (role, body, model) => markdown([
      `name: clckernel-${role}`,
      `description: ${DESCRIPTIONS[role]}`,
      `model: ${model ? yamlScalar(model) : role === 'builder' ? 'sonnet' : 'haiku'}`,
      `tools: ${role === 'builder' ? 'Read, Edit, Write, Glob, Grep, Bash' : 'Read, Glob, Grep'}`,
      ...(role === 'explorer' ? ['omitClaudeMd: true'] : []),
    ], body),
  },
  codex: {
    dir: '.codex/agents',
    suffix: '.toml',
    render: (role, body, model) => [
      `name = "clckernel-${role}"`,
      `description = ${JSON.stringify(DESCRIPTIONS[role])}`,
      ...(model ? [`model = ${JSON.stringify(model)}`] : []),
      `developer_instructions = '''\n${body}'''`,
      ...(role === 'explorer' ? ['', '[features]', 'shell_tool = false'] : []),
    ].join('\n') + '\n',
  },
  copilot: {
    dir: '.github/agents',
    suffix: '.agent.md',
    render: (role, body, model) => markdown([
      `name: clckernel-${role}`,
      `description: ${DESCRIPTIONS[role]}`,
      ...modelLine(model),
      `tools: ${role === 'builder' ? "['read', 'edit', 'search', 'execute']" : "['read', 'search']"}`,
    ], body),
  },
  cursor: {
    dir: '.cursor/agents',
    suffix: '.md',
    render: (role, body, model) => markdown([
      `name: clckernel-${role}`,
      `description: ${DESCRIPTIONS[role]}`,
      ...modelLine(model),
      ...(role === 'explorer' ? ['readonly: true'] : []),
    ], body),
  },
  gemini: {
    dir: '.gemini/agents',
    suffix: '.md',
    render: (role, body, model) => markdown([
      `name: clckernel-${role}`,
      `description: ${DESCRIPTIONS[role]}`,
      ...modelLine(model),
      ...(role === 'explorer' ? ['tools:', '  - read_file', '  - grep_search'] : []),
    ], body),
  },
  opencode: {
    dir: '.opencode/agents',
    suffix: '.md',
    render: (role, body, model) => {
      const deny = (action) => [`  - action: ${action}`, '    resource: "*"', '    effect: deny'];
      return markdown([
        `description: ${DESCRIPTIONS[role]}`,
        'mode: subagent',
        ...modelLine(model),
        'permissions:',
        ...(role === 'explorer' ? [...deny('edit'), ...deny('shell')] : deny('subagent')),
      ], body);
    },
  },
};

/** Tool names, sorted: the order of the registry and of `all`. */
const ROLE_AGENT_TOOLS = Object.keys(TOOLS).sort();

/** File name of a role agent for a tool (e.g. clckernel-builder.agent.md). */
const fileName = (tool, role) => `clckernel-${role}${TOOLS[tool].suffix}`;

/** Path of a role agent in a project (POSIX). */
const projectPath = (tool, role) => `${TOOLS[tool].dir}/${fileName(tool, role)}`;

/** Path of the rendered template the kernel ships. */
const templatePath = (tool, role) => path.join(TEMPLATES_DIR, tool, fileName(tool, role));

/** The body of a role (its rules and closing report), shared by every tool. */
const readBody = (role) => fs.readFileSync(path.join(TEMPLATES_DIR, `${role}.md`), 'utf-8');

/**
 * The file of one role for one tool.
 * @param {string} tool - One of ROLE_AGENT_TOOLS
 * @param {string} role - builder | explorer
 * @param {string|null} [model] - Model id configured in agents.models
 * @returns {string}
 */
function renderRoleAgent(tool, role, model = null) {
  const body = readBody(role);
  if (tool === 'codex' && body.includes("'''")) {
    throw new Error(`templates/role-agents/${role}.md contains ''' and cannot be a TOML literal string`);
  }
  return TOOLS[tool].render(role, body, model);
}

/**
 * Checks the tools named by --add-agents, before anything is written.
 * @param {string[]|'all'|undefined} value
 * @returns {string[]} The tools, sorted
 * @throws {Error} naming an unknown tool
 */
function resolveRoleAgentTools(value) {
  if (value === undefined || value === null || value === false) return [];
  if (value === 'all') return [...ROLE_AGENT_TOOLS];
  const unknown = value.filter((name) => !ROLE_AGENT_TOOLS.includes(name));
  if (unknown.length > 0) {
    throw new Error(`--add-agents: unknown tool(s) ${unknown.join(', ')} (available: ${ROLE_AGENT_TOOLS.join(', ')}, all)`);
  }
  return ROLE_AGENT_TOOLS.filter((name) => value.includes(name));
}

module.exports = {
  ROLES,
  ROLE_AGENT_TOOLS,
  TOOLS,
  DESCRIPTIONS,
  TEMPLATES_DIR,
  fileName,
  projectPath,
  templatePath,
  readBody,
  renderRoleAgent,
  resolveRoleAgentTools,
};
