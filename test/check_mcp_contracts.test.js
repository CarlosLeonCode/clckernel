/**
 * check_mcp_contracts with contracts_modules configured: MCP tool
 * registrations (registerTool and the deprecated tool()) take their input
 * schema from a contracts module, never an inline zod schema; with
 * forbid_data_clients: true the file imports no data client. A compliant
 * server and each violation. The defaults: test/review_fixes_guards.test.js.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { spawnSync } = require('child_process');
const { createGitRepo, teardown } = require('./helpers');

const check = require('../tools/check_mcp_contracts');

const pkg = (deps) => `${JSON.stringify({ name: 'mcp', dependencies: deps }, null, 2)}\n`;
const BASE = {
  'package.json': pkg({ '@modelcontextprotocol/sdk': '^1.0.0', zod: '^3.0.0', '@acme/contracts': '*' }),
  '.clckernel.yaml': 'mcp_contracts:\n  contracts_modules:\n    - "@acme/contracts"\n',
};
const HEAD = `import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { CreateItemInput, contracts } from "@acme/contracts";
import * as more from "@acme/contracts/items";
import { createItem } from "../use-cases/create-item";

export const server = new McpServer({ name: "acme", version: "1.0.0" });
`;

async function run(staged, committed = BASE) {
  const dir = createGitRepo(committed, staged);
  try {
    return await check(dir);
  } finally {
    teardown(dir);
  }
}
const rules = (res) => Object.values(res.data.violations).flat().map((v) => v.rule);

describe('check_mcp_contracts: compliant server', () => {
  it('registerTool and the legacy tool() with contracts schemas pass', async () => {
    const source = `${HEAD}
server.registerTool(
  "create_item",
  { title: "Create item", description: "Creates an item", inputSchema: CreateItemInput.shape },
  async (input) => ({ content: [{ type: "text", text: JSON.stringify(await createItem(input)) }] }),
);
server.registerTool("list_items", { description: "Lists", inputSchema: contracts.ListItemsInput }, async () => ({ content: [] }));
server.registerTool("ping", { description: "No input", inputSchema: contracts.Empty }, async () => ({ content: [] }));
server.tool("archive_item", "Archives an item", more.ArchiveItemInput.shape, async (input) => ({ content: [] }));
server.tool("health", more.HealthInput.shape, async () => ({ content: [] }));
// server.registerTool("x", { inputSchema: z.object({}) }, cb) in a comment is ignored
`;
    const res = await run({ 'src/server.ts': source });
    assert.strictEqual(res.exitCode, 0, JSON.stringify(res, null, 2));
  });
});

describe('check_mcp_contracts: inline schemas', () => {
  for (const [name, registration] of Object.entries({
    'registerTool + inputSchema: z.object(...)': 'server.registerTool("t", { inputSchema: z.object({ id: z.string() }) }, async () => ({ content: [] }));',
    'registerTool + raw shape { id: z.string() }': 'server.registerTool("t", { description: "d", inputSchema: { id: z.string() } }, async () => ({ content: [] }));',
    'legacy tool() + raw shape': 'server.tool("t", "desc", { id: z.string().uuid() }, async () => ({ content: [] }));',
    'legacy tool() + z.object(...).shape': 'server.tool("t", z.object({ id: z.string() }).shape, async () => ({ content: [] }));',
  })) {
    it(`${name} => inline_schema`, async () => {
      const res = await run({ 'src/server.ts': `${HEAD}\n${registration}\n` });
      assert.strictEqual(res.exitCode, 1);
      assert.deepStrictEqual(rules(res), ['inline_schema']);
      assert.match(res.data.violations['src/server.ts'][0].message, /"t"/);
    });
  }
});

describe('check_mcp_contracts: schema source', () => {
  it('a schema declared in the tool file => schema_source', async () => {
    const source = `${HEAD}\nconst LocalInput = CreateItemInput.extend({});\nserver.registerTool("t", { inputSchema: LocalInput }, async () => ({ content: [] }));\n`;
    const res = await run({ 'src/server.ts': source });
    assert.deepStrictEqual(rules(res), ['schema_source']);
  });

  it('a schema imported from another module => schema_source naming the module', async () => {
    const source = `${HEAD}\nimport { Other } from "./schemas";\nserver.registerTool("t", { inputSchema: Other }, async () => ({ content: [] }));\n`;
    const res = await run({ 'src/server.ts': source });
    assert.deepStrictEqual(rules(res), ['schema_source']);
    assert.match(res.data.violations['src/server.ts'][0].message, /\.\/schemas/);
  });

  it('without contracts_modules, imported, local and inline schemas all pass', async () => {
    const committed = { 'package.json': BASE['package.json'] };
    const ok = await run({ 'src/server.ts': `${HEAD}\nimport { Other } from "./schemas";\nserver.registerTool("t", { inputSchema: Other }, async () => ({ content: [] }));\n` }, committed);
    assert.strictEqual(ok.exitCode, 0, JSON.stringify(ok));
    const local = await run({ 'src/server.ts': `${HEAD}\nconst Local = z.object({});\nserver.registerTool("t", { inputSchema: Local }, async () => ({ content: [] }));\nserver.registerTool("u", { inputSchema: z.object({}) }, async () => ({ content: [] }));\n` }, committed);
    assert.deepStrictEqual(rules(local), []);
  });
});

describe('check_mcp_contracts: data clients in tool files (forbid_data_clients: true)', () => {
  const FORBID = { ...BASE, '.clckernel.yaml': `${BASE['.clckernel.yaml']}  forbid_data_clients: true\n` };
  for (const mod of ['@supabase/supabase-js', 'drizzle-orm/pg-core', '@prisma/client', 'pg']) {
    it(`a tool file importing ${mod} => data_client`, async () => {
      const source = `${HEAD}\nimport { thing } from "${mod}";\nserver.registerTool("t", { inputSchema: CreateItemInput }, async () => ({ content: [] }));\n`;
      const res = await run({ 'src/server.ts': source }, FORBID);
      assert.deepStrictEqual(rules(res), ['data_client']);
      assert.match(res.data.violations['src/server.ts'][0].message, new RegExp(mod.replace(/[/.@-]/g, '.')));
    });
  }

  it('require() of a data client counts too; the default (false) allows it', async () => {
    const source = `${HEAD}\nconst { createClient } = require("@supabase/supabase-js");\nserver.registerTool("t", { inputSchema: CreateItemInput }, async () => ({ content: [] }));\n`;
    assert.deepStrictEqual(rules(await run({ 'src/server.ts': source }, FORBID)), ['data_client']);
    assert.strictEqual((await run({ 'src/server.ts': source })).exitCode, 0);
  });

  it('a file that registers no tool may import a data client', async () => {
    const res = await run({ 'src/db.ts': 'import { createClient } from "@supabase/supabase-js";\nexport const db = createClient("u", "k");\n' }, FORBID);
    assert.strictEqual(res.exitCode, 0);
  });
});

describe('check_mcp_contracts: which .tool(…) calls are registrations', () => {
  const MCP = { 'package.json': BASE['package.json'] };
  const IMPORTS = {
    'a value import': 'import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";\n',
    'a type-only import': 'import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";\n',
    'an import without spaces': 'import{McpServer}from"@modelcontextprotocol/sdk/server/mcp.js";\n',
    'require': 'const { McpServer } = require("@modelcontextprotocol/sdk/server/mcp.js");\n',
  };
  const SDK = IMPORTS['a value import'];
  const found = async (source, committed = MCP) => rules(await run({ 'src/file.ts': source }, committed));

  it('the reported file: a .tool(…) of another library is not a registration', async () => {
    const source = [
      'export async function readSize(bin, path) {',
      "  const out = await bin.tool('sips', ['-g', 'all', path]);",
      '  return out.stdout;',
      '}',
      '',
    ].join('\n');
    assert.deepStrictEqual(await found(source), []);
    assert.deepStrictEqual(await found(SDK + source), [], 'nor in a file that imports the SDK');
  });

  for (const literal of ["['-g', 'all']", "'text'", '`a ${b}`', '42', '-1', '{ cwd: "." }', '{ run: () => 1 }', 'true', 'false', 'null', '/x/g', "('text')", "['a'] as const"]) {
    it(`a last argument that is the literal ${literal} is never the callback`, async () => {
      const source = `export const r = (x, b) => x.tool("t", ${literal});\n`;
      assert.deepStrictEqual(await found(source), []);
      assert.deepStrictEqual(await found(SDK + source), []);
    });
  }

  for (const fn of [
    'async () => ({})', '() => ({})', 'extra => ({ extra })', 'async extra => ({ extra })',
    'function () { return {}; }', 'async function run() { return {}; }', 'function* () {}',
    'async (): Promise<{ content: string[] }> => ({ content: [] })', '<T>(x: T) => x',
    '(async () => ({}))', '(async () => ({})) as Handler', 'function () {}.bind(this)',
  ]) {
    it(`an inline function (${fn}) is a registration without an SDK import`, async () => {
      const source = `export const reg = (s) => { s.tool("t", ${fn}) };\n`;
      assert.deepStrictEqual(await found(source), ['missing_schema']);
    });
  }

  for (const [name, head] of Object.entries(IMPORTS)) {
    it(`a handler passed by name is a registration with ${name}`, async () => {
      assert.deepStrictEqual(await found(`${head}export const reg = (server) => server.tool("t", handler);\n`), ['missing_schema']);
    });
  }

  for (const handler of ['handler', 'handlers.run', 'wrap(async () => ({}))', 'handler as Handler', 'handler as () => void']) {
    it(`${handler} is a registration only with an SDK import`, async () => {
      const source = `export const reg = (server) => server.tool("t", ${handler});\n`;
      assert.deepStrictEqual(await found(source), []);
      assert.deepStrictEqual(await found(SDK + source), ['missing_schema']);
    });
  }

  it('the package name in a comment or a string is not an import', async () => {
    const source = '// import x from "@modelcontextprotocol/sdk"\nconst s = \'from "@modelcontextprotocol/sdk"\';\nbin.tool("t", handler);\n';
    assert.deepStrictEqual(await found(source), []);
  });

  it('registerTool needs no SDK import', async () => {
    assert.deepStrictEqual(await found('export const reg = (s) => s.registerTool("t", { description: "d" }, handler);\n'), ['missing_schema']);
  });

  it('data_client follows the same rule', async () => {
    const forbid = { ...MCP, '.clckernel.yaml': 'mcp_contracts:\n  forbid_data_clients: true\n' };
    const db = 'import { Pool } from "pg";\n';
    assert.deepStrictEqual(await found(`${db}bin.tool("sips", ["-g"]);\n`, forbid), []);
    assert.deepStrictEqual(await found(`${db}export const reg = (s) => s.tool("t", Input.shape, async (): Promise<Map<string, X>> => run());\n`, forbid), ['data_client']);
  });
});

describe('check_mcp_contracts: scope', () => {
  it('a package without @modelcontextprotocol/sdk is not checked', async () => {
    const res = await run({ 'src/server.ts': 'server.tool("t", { id: z.string() }, async () => ({}));\n' }, { 'package.json': pkg({ zod: '3' }) });
    assert.strictEqual(res.exitCode, 0);
  });

  it('test files are skipped', async () => {
    const res = await run({ 'src/server.test.ts': `${HEAD}\nserver.registerTool("t", { inputSchema: z.object({}) }, async () => ({ content: [] }));\n` });
    assert.strictEqual(res.exitCode, 0);
  });

  it('run as a script: JSON and exit 1 on a violation', () => {
    const dir = createGitRepo(BASE, { 'src/server.ts': `${HEAD}\nserver.registerTool("t", { inputSchema: z.object({}) }, async () => ({ content: [] }));\n` });
    try {
      const res = spawnSync(process.execPath, [path.join(__dirname, '..', 'tools', 'check_mcp_contracts.js')], { cwd: dir, encoding: 'utf-8' });
      assert.strictEqual(res.status, 1, res.stderr);
      assert.strictEqual(JSON.parse(res.stdout).name, 'check_mcp_contracts');
    } finally {
      teardown(dir);
    }
  });
});
