const { describe, it } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const pkg = require('../package.json');
const lock = require('../package-lock.json');
const { consumerPath } = require('../scripts/build-known-hashes');

// Node 18, and 20/22 before 20.19/22.12, cannot require() an ES module. Newer
// versions can, so the flag turns that off to run the CLI as those do.
const NO_REQUIRE_ESM = ['--experimental-require-module', '--require-module']
  .filter((flag) => process.allowedNodeEnvironmentFlags.has(flag))
  .slice(0, 1)
  .map((flag) => flag.replace(/^--/, '--no-'));

/** The lowest version a `>=` range admits, as [major, minor, patch]. */
function minimum(range) {
  const lowest = String(range).split('||')
    .map((part) => (part.match(/\d+(\.\d+)*/) || ['0'])[0].split('.').map(Number))
    .map(([major, minor = 0, patch = 0]) => [major, minor, patch]);
  return lowest.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2])[0];
}

const isNewer = (a, b) => (a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) > 0;

describe('the CLI starts on every Node version in engines', () => {
  for (const flag of ['--version', '--help']) {
    it(`\`clckernel ${flag}\` runs where require() cannot load ES modules`, () => {
      const res = spawnSync(process.execPath, [...NO_REQUIRE_ESM, path.join(ROOT, 'bin', 'cli.js'), flag], { encoding: 'utf-8' });
      assert.strictEqual(res.status, 0, res.stderr);
    });
  }

  it('no production dependency asks for a newer Node than package.json', () => {
    const promised = minimum(pkg.engines.node);
    const tooNew = Object.entries(lock.packages)
      .filter(([name, entry]) => name && !entry.dev && entry.engines && entry.engines.node)
      .filter(([, entry]) => isNewer(minimum(entry.engines.node), promised))
      .map(([name, entry]) => `${name}: ${entry.engines.node}`);
    assert.deepStrictEqual(tooNew, []);
  });
});

describe('Python bytecode is neither recorded nor published', () => {
  it('the known hashes leave __pycache__ out', () => {
    assert.strictEqual(consumerPath('tools/__pycache__/audit.cpython-313.pyc'), null);
    assert.strictEqual(consumerPath('tools/audit.py'), 'tools/audit.py');
  });

  it('npm pack leaves __pycache__ out', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clckernel-pack-'));
    try {
      fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'pack-check', version: '1.0.0', files: pkg.files }));
      fs.mkdirSync(path.join(dir, 'tools', '__pycache__'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'tools', 'audit.py'), '');
      fs.writeFileSync(path.join(dir, 'tools', '__pycache__', 'audit.cpython-313.pyc'), '');
      const res = spawnSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: dir, encoding: 'utf-8' });
      assert.strictEqual(res.status, 0, res.stderr);
      const parsed = JSON.parse(res.stdout);
      const [entry] = Array.isArray(parsed) ? parsed : Object.values(parsed);
      const files = entry.files.map((file) => file.path).sort();
      assert.deepStrictEqual(files, ['package.json', 'tools/audit.py']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
