/**
 * sdds/risk-spec-gate: check_risk_spec requires a local spec naming every
 * staged high-risk file (CI, migrations, auth and payments, secrets files,
 * the harness). One group per item of the TDD plan (1-11).
 */
const { describe, it } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { createTmpProject, createGitRepo, teardown, git, withRegistry, plannedGuards } = require('./helpers');
const { autoDetectStack } = require('../src/detector');
const { generateHarness } = require('../src/generator');
const { updateHarness, whatsNew } = require('../src/updater');
const { SAFEGUARD_CATALOG, bundledGuard } = require('../src/catalog');

const ROOT = path.resolve(__dirname, '..');
const TOOLS = path.join(ROOT, 'tools');
const GUARD = path.join(TOOLS, 'check_risk_spec.js');
const REGISTRY = 'tools/.clckernel-managed.json';

const loadGuard = () => require(GUARD);
const write = (dir, rel, content) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), content);
};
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
const python = (code, args = []) =>
  spawnSync('python3', ['-c', code, ...args], { encoding: 'utf-8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });

/**
 * Runs the guard on a repository: `committed` files in the first commit,
 * `staged` files staged, `local` files written to the working tree only
 * (specs are gitignored in a real project).
 */
async function run({ committed = {}, staged = {}, local = {} }, sub = '') {
  const dir = createGitRepo(committed, staged);
  try {
    for (const [rel, content] of Object.entries(local)) write(dir, rel, content);
    return await loadGuard()(path.join(dir, sub));
  } finally {
    teardown(dir);
  }
}
const files = (res) => res.data.violations.map((v) => v.file).sort();

// ── Items 1-4: a staged high-risk file needs a spec naming it ───────────────

describe('items 1-4: a staged high-risk file needs a local spec naming it', () => {
  const CI = { '.github/workflows/ci.yml': 'on: push\n' };

  it('1: a staged workflow without a spec fails, naming the file, the CI rule and the spec to create', async () => {
    const res = await run({ staged: CI });
    assert.strictEqual(res.exitCode, 1, JSON.stringify(res.data));
    assert.strictEqual(res.skipped, false);
    assert.strictEqual(res.name, 'check_risk_spec');
    assert.strictEqual(res.data.violations.length, 1);
    const [v] = res.data.violations;
    assert.strictEqual(v.file, '.github/workflows/ci.yml');
    assert.strictEqual(v.rule, 'CI');
    assert.match(v.message, /CI/);
    assert.match(v.message, /sdds\/<change>\/01-spec\.md/);
    assert.ok(v.message.includes('.github/workflows/ci.yml'), v.message);
    assert.ok(!v.message.includes('on: push'), 'file contents are never printed');
  });

  it('2: a spec naming the path covers it', async () => {
    const res = await run({ staged: CI, local: { 'sdds/x/01-spec.md': '# x\n\nTouches `.github/workflows/ci.yml`.\n' } });
    assert.strictEqual(res.exitCode, 0, JSON.stringify(res.data));
    assert.strictEqual(res.skipped, false);
  });

  it('2b: a spec named spec.md (the generated feature text) counts too', async () => {
    const res = await run({ staged: CI, local: { 'sdds/x/spec.md': '.github/workflows/ci.yml\n' } });
    assert.strictEqual(res.exitCode, 0, JSON.stringify(res.data));
  });

  it('3: a spec that names another path does not cover it', async () => {
    const res = await run({ staged: CI, local: { 'sdds/x/01-spec.md': 'Touches `.github/workflows/release.yml`.\n' } });
    assert.strictEqual(res.exitCode, 1, JSON.stringify(res.data));
    assert.deepStrictEqual(files(res), ['.github/workflows/ci.yml']);
  });

  it('4: a spec naming a directory prefix ending in / covers the files under it', async () => {
    const res = await run({
      staged: { 'db/migrate/001_init.rb': 'class Init; end\n' },
      local: { 'sdds/schema/01-spec.md': 'Every file under `db/migrate/` changes.\n' },
    });
    assert.strictEqual(res.exitCode, 0, JSON.stringify(res.data));
  });

  it('4b: the same name without the trailing / is not a prefix', async () => {
    const res = await run({
      staged: { 'db/migrate/001_init.rb': 'class Init; end\n' },
      local: { 'sdds/schema/01-spec.md': 'The db/migrate folder changes.\n' },
    });
    assert.strictEqual(res.exitCode, 1, JSON.stringify(res.data));
  });

  it('4c: a folder prefix that is not itself high risk does not cover (src/ is named by most specs)', async () => {
    const staged = { 'src/auth/token.js': 'module.exports = 1;\n' };
    const broad = await run({ staged, local: { 'sdds/x/01-spec.md': 'Code lives in `src/`.\n' } });
    assert.strictEqual(broad.exitCode, 1, JSON.stringify(broad.data));
    const ci = await run({ staged: CI, local: { 'sdds/x/01-spec.md': 'Touches `.github/`.\n' } });
    assert.strictEqual(ci.exitCode, 1, JSON.stringify(ci.data));
  });

  it('4e: a spec last changed before the last commit does not cover, and the message says to update it', async () => {
    const dir = createGitRepo({ 'README.md': '# x\n' }, CI);
    try {
      write(dir, 'sdds/old/01-spec.md', 'Touches `.github/workflows/ci.yml`.\n');
      const headSeconds = Number(git(dir, 'log', '-1', '--format=%ct'));
      const before = new Date((headSeconds - 3600) * 1000);
      fs.utimesSync(path.join(dir, 'sdds/old/01-spec.md'), before, before);
      const res = await loadGuard()(dir);
      assert.strictEqual(res.exitCode, 1, JSON.stringify(res.data));
      assert.deepStrictEqual(files(res), ['.github/workflows/ci.yml']);
      assert.match(res.data.violations[0].message, /sdds\/old\/01-spec\.md/);
      assert.match(res.data.violations[0].message, /before the last commit/);

      fs.utimesSync(path.join(dir, 'sdds/old/01-spec.md'), new Date(), new Date());
      const fresh = await loadGuard()(dir);
      assert.strictEqual(fresh.exitCode, 0, JSON.stringify(fresh.data));
    } finally {
      teardown(dir);
    }
  });

  it('4d: a folder prefix that is itself high risk covers', async () => {
    const res = await run({
      staged: { 'src/auth/token.js': 'module.exports = 1;\n' },
      local: { 'sdds/x/01-spec.md': 'Everything under `src/auth/` changes.\n' },
    });
    assert.strictEqual(res.exitCode, 0, JSON.stringify(res.data));
  });
});

// ── Item 5: an ordinary change is skipped ───────────────────────────────────

describe('item 5: a change with no high-risk file costs nothing', () => {
  it('a staged src/app.js is skipped', async () => {
    const res = await run({ staged: { 'src/app.js': 'module.exports = 1;\n' } });
    assert.strictEqual(res.exitCode, 0);
    assert.strictEqual(res.skipped, true);
    assert.match(res.data.message, /high-risk/i);
  });
});

// ── Item 6: the default classification ──────────────────────────────────────

describe('item 6: default classification, one path per rule group', () => {
  const HIGH = {
    '.github/workflows/ci.yml': 'CI',
    '.gitlab-ci.yml': 'CI',
    '.circleci/config.yml': 'CI',
    Jenkinsfile: 'CI',
    'azure-pipelines.yml': 'CI',
    'bitbucket-pipelines.yml': 'CI',
    'app/migrations/0001_initial.py': 'migration',
    'migrations/0002.sql': 'migration',
    'alembic/versions/abc123_add.py': 'migration',
    'db/migrate/001_init.rb': 'migration',
    'database/migrations/2024_create.php': 'migration',
    'prisma/migrations/20240101/migration.sql': 'migration',
    'src/auth/token.js': 'auth/payment',
    'src/session.ts': 'auth/payment',
    'api/Login.py': 'auth/payment',
    'lib/Payments/charge.rb': 'auth/payment',
    'web/checkout/page.tsx': 'auth/payment',
    'billing.go': 'auth/payment',
    '.env': 'secrets file',
    '.env.local': 'secrets file',
    '.clckernel.yml': 'harness',
    '.githooks/pre-commit': 'harness',
    'tools/guards/check_x.js': 'harness',
  };
  const ORDINARY = [
    'src/authority.js',
    'src/app.js',
    'docs/authentication-guide.md',
    'src/sessionStore.js',
    'README.md',
  ];

  it('classifies each high-risk path with its rule, and none of the ordinary ones', async () => {
    const staged = {};
    for (const rel of [...Object.keys(HIGH), ...ORDINARY]) staged[rel] = rel === '.clckernel.yml' ? '# config\n' : 'x\n';
    const res = await run({ staged });
    assert.strictEqual(res.exitCode, 1);
    const got = Object.fromEntries(res.data.violations.map((v) => [v.file, v.rule]));
    assert.deepStrictEqual(got, HIGH);
  });
});

// ── Item 7: the risk config key ─────────────────────────────────────────────

describe('item 7: risk.paths, risk.ignore and risk.specs', () => {
  const CI = '.github/workflows/ci.yml';

  it('risk.paths replaces the default classification', async () => {
    const res = await run({
      committed: { '.clckernel.yaml': 'risk:\n  paths:\n    - "src/core/**"\n' },
      staged: { 'src/core/engine.js': 'x\n', [CI]: 'on: push\n', 'src/auth/token.js': 'x\n' },
    });
    assert.strictEqual(res.exitCode, 1);
    assert.deepStrictEqual(files(res), ['src/core/engine.js']);
    assert.strictEqual(res.data.violations[0].rule, 'risk.paths');
  });

  it('risk.ignore exempts a matching file', async () => {
    const res = await run({
      committed: { '.clckernel.yaml': 'risk:\n  ignore:\n    - ".github/workflows/docs.yml"\n' },
      staged: { [CI]: 'on: push\n', '.github/workflows/docs.yml': 'on: push\n' },
    });
    assert.strictEqual(res.exitCode, 1);
    assert.deepStrictEqual(files(res), [CI]);
  });

  it('risk.specs moves the spec lookup', async () => {
    const config = { '.clckernel.yaml': 'risk:\n  specs:\n    - "docs/specs/*.md"\n' };
    const old = await run({ committed: config, staged: { [CI]: 'x\n' }, local: { 'sdds/x/01-spec.md': `${CI}\n` } });
    assert.strictEqual(old.exitCode, 1, 'the default spec files no longer count');
    assert.match(old.data.violations[0].message, /docs\/specs\/\*\.md/);
    const moved = await run({ committed: config, staged: { [CI]: 'x\n' }, local: { 'docs/specs/ci.md': `${CI}\n` } });
    assert.strictEqual(moved.exitCode, 0, JSON.stringify(moved.data));
  });
});

// ── Item 8: managed harness files count ─────────────────────────────────────

describe('item 8: a managed harness file is classified', () => {
  it('a staged .githooks/pre-commit listed in the registry needs a spec', async () => {
    const res = await run({
      committed: withRegistry({ '.githooks/pre-commit': '#!/bin/sh\n' }),
      staged: { '.githooks/pre-commit': '#!/bin/sh\nexit 0\n' },
    });
    assert.strictEqual(res.exitCode, 1, JSON.stringify(res.data));
    assert.deepStrictEqual(files(res), ['.githooks/pre-commit']);
    assert.strictEqual(res.data.violations[0].rule, 'harness');
  });
});

// ── Item 9: only staged mode is enforced ────────────────────────────────────

describe('item 9: last-commit mode and no repository are skipped with the reason', () => {
  it('nothing staged (last-commit mode) is skipped, even with a high-risk file in HEAD', async () => {
    const res = await run({ committed: { '.github/workflows/ci.yml': 'on: push\n' } });
    assert.strictEqual(res.exitCode, 0);
    assert.strictEqual(res.skipped, true);
    assert.match(res.data.message, /last-commit/);
    assert.match(res.data.message, /local/);
  });

  it('a directory outside git is skipped', async () => {
    const dir = createTmpProject({ '.github/workflows/ci.yml': 'on: push\n' });
    try {
      const res = await loadGuard()(dir);
      assert.strictEqual(res.exitCode, 0);
      assert.strictEqual(res.skipped, true);
      assert.match(res.data.message, /git/i);
    } finally {
      teardown(dir);
    }
  });

  it('run from a project in a subdirectory, paths are read relative to that project', async () => {
    const res = await run({
      staged: { 'app/.github/workflows/ci.yml': 'on: push\n', 'other/.env': 'X=1\n' },
      local: { 'app/sdds/x/01-spec.md': '.github/workflows/ci.yml\n' },
    }, 'app');
    assert.strictEqual(res.exitCode, 0, JSON.stringify(res.data));
    const failing = await run({ staged: { 'app/.env': 'X=1\n' } }, 'app');
    assert.strictEqual(failing.exitCode, 1);
    assert.deepStrictEqual(files(failing), ['app/.env']);
  });

  it('the CLI prints the JSON result and exits with its code', () => {
    const dir = createGitRepo({}, { '.gitlab-ci.yml': 'stages: []\n' });
    try {
      const res = spawnSync(process.execPath, [GUARD, dir], { cwd: dir, encoding: 'utf-8' });
      assert.strictEqual(res.status, 1, res.stderr);
      assert.strictEqual(JSON.parse(res.stdout).data.violations[0].file, '.gitlab-ci.yml');
    } finally {
      teardown(dir);
    }
  });
});

// ── Item 10: config validation, JS/Python parity ────────────────────────────

describe('item 10: the risk key in tools/_config.js and tools/_config.py', () => {
  const { validateConfig } = require('../tools/_config.js');
  const BAD = [
    [{ risk: { paths: 'x' } }, 'risk.paths'],
    [{ risk: { ignore: 'x' } }, 'risk.ignore'],
    [{ risk: { specs: [''] } }, 'risk.specs[0]'],
    [{ risk: { tiers: [] } }, 'risk.tiers'],
    [{ risk: [] }, 'risk'],
  ];

  it('defaults: built-in classification and spec files, nothing ignored', () => {
    assert.deepStrictEqual(validateConfig({}, '.clckernel.yaml').config.risk, { paths: null, ignore: [], specs: null });
    assert.deepStrictEqual(
      validateConfig({ risk: { paths: ['a/**'], ignore: ['b'], specs: ['c/*.md'] } }).config.risk,
      { paths: ['a/**'], ignore: ['b'], specs: ['c/*.md'] },
    );
  });

  it('invalid values throw a ConfigError naming the key', () => {
    for (const [raw, key] of BAD) {
      assert.throws(() => validateConfig(raw, '.clckernel.yaml'), (err) => err.key === key, key);
    }
  });

  it('the Python twin returns the same config and error keys', () => {
    const cases = [{}, { risk: { paths: ['a/**'], ignore: ['b'], specs: ['c/*.md'] } }, ...BAD.map(([raw]) => raw)];
    const js = cases.map((raw) => {
      try {
        return validateConfig(raw, '.clckernel.yaml');
      } catch (err) {
        return { error: err.key };
      }
    });
    const res = python([
      'import json, sys',
      `sys.path.insert(0, ${JSON.stringify(TOOLS)})`,
      'import _config',
      'out = []',
      'for raw in json.loads(sys.argv[1]):',
      '    try:',
      '        config, warnings = _config.validate_config(raw, ".clckernel.yaml")',
      '        out.append({"config": config, "warnings": warnings})',
      '    except _config.ConfigError as err:',
      '        out.append({"error": err.key})',
      'print(json.dumps(out))',
    ].join('\n'), [JSON.stringify(cases)]);
    assert.strictEqual(res.status, 0, res.stderr);
    assert.deepStrictEqual(JSON.parse(res.stdout), js);
  });
});

// ── Item 11: catalog and update --add-guards ────────────────────────────────

describe('item 11: catalog entry and update --add-guards check_risk_spec', () => {
  const NEXT = `${JSON.stringify({ name: 'web', private: true, dependencies: { next: '^15.0.0' } })}\n`;
  const installed = (projectFiles) => {
    const dir = createTmpProject(projectFiles);
    git(dir, 'init', '-q');
    git(dir, 'config', 'user.email', 'test@test.com');
    git(dir, 'config', 'user.name', 'Test');
    git(dir, 'config', 'commit.gpgsign', 'false');
    quietly(() => generateHarness(dir, autoDetectStack(dir)));
    return dir;
  };

  it('the catalog entry: since 2.4.0, optional (manifest false), blocking, JS-only, security lens', () => {
    const e = SAFEGUARD_CATALOG.find((x) => x.name === 'check_risk_spec');
    assert.ok(e, 'check_risk_spec is in the catalog');
    assert.strictEqual(e.since, '2.4.0');
    assert.strictEqual(e.manifest, false);
    assert.strictEqual(e.planned, false);
    assert.strictEqual(e.severity, 'error');
    assert.strictEqual(e.gate_mode, 'hard');
    assert.strictEqual(e.applies_when, 'always');
    assert.strictEqual(e.lens, 'security');
    assert.strictEqual(e.file, 'check_risk_spec.js');
    assert.deepStrictEqual([...e.config_keys], ['risk', 'exclude_paths', 'guard_exclude']);
    assert.strictEqual(bundledGuard('check_risk_spec').command, 'node tools/check_risk_spec.js');
    assert.match(e.adopt, /spec/);
  });

  it('the audit orchestrators group it under the security lens without the catalog', () => {
    assert.match(fs.readFileSync(path.join(TOOLS, 'audit.js'), 'utf-8'), /^\s*check_risk_spec: 'security',$/m);
    assert.match(fs.readFileSync(path.join(TOOLS, 'audit.py'), 'utf-8'), /^\s*"check_risk_spec": "security",$/m);
  });

  it('with a registry at 2.3.0, whatsNew lists it as blocking', () => {
    const news = whatsNew({ installedVersion: '2.3.0', installed: [], offered: [] });
    const item = news.find((x) => x.name === 'check_risk_spec');
    assert.ok(item, JSON.stringify(news));
    assert.strictEqual(item.blocking, true);
    assert.strictEqual(item.command, 'npx clckernel update --add-guards check_risk_spec');
  });

  it('a fresh install does not bring it', () => {
    const dir = installed({ 'package.json': NEXT });
    try {
      assert.ok(!fs.existsSync(path.join(dir, 'tools', 'check_risk_spec.js')));
    } finally {
      teardown(dir);
    }
  });

  it('update --add-guards check_risk_spec installs it, records it and the hook runs it', () => {
    const dir = installed({ 'README.md': '# A project of an unknown stack\n' });
    try {
      quietly(() => updateHarness(dir, { addGuards: ['check_risk_spec'] }));
      assert.ok(fs.existsSync(path.join(dir, 'tools', 'check_risk_spec.js')));
      const registry = JSON.parse(fs.readFileSync(path.join(dir, REGISTRY), 'utf-8'));
      assert.ok(registry.extraGuards.includes('check_risk_spec'), JSON.stringify(registry.extraGuards));
      assert.ok(plannedGuards(dir).includes('check_risk_spec.js'), 'the hook (audit orchestrator) runs it');
    } finally {
      teardown(dir);
    }
  });
});
