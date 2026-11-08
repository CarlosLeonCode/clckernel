/**
 * check_ui_reuse decides per changed file with the nearest package.json (read
 * from the snapshot): a file of a package that depends on neither react nor
 * next is not React UI (a TypeScript library that builds an HTML string, say)
 * and is not checked. A file of a React package is checked as before, and so
 * is a file with no package.json above it.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { spawnSync } = require('child_process');
const { createGitRepo, teardown } = require('./helpers');

const GUARD = path.resolve(__dirname, '..', 'tools', 'check_ui_reuse.js');
const BASE = {
  'package.json': JSON.stringify({ name: 'mono', private: true, workspaces: ['apps/*', 'packages/*'] }),
  'apps/web/package.json': JSON.stringify({ name: 'web', dependencies: { next: '14.0.0', react: '18.0.0' } }),
  'apps/spa/package.json': JSON.stringify({ name: 'spa', dependencies: { react: '18.0.0' } }),
  'packages/lib/package.json': JSON.stringify({ name: 'lib', devDependencies: { typescript: '5.0.0' } }),
};
const HTML_STRING = 'export const html = `<button>x</button><input type="checkbox">`;\n';
const RAW_BUTTON = 'export const Save = () => <button onClick={save}>Save</button>;\n';

function runGuard(staged, committed = BASE) {
  const dir = createGitRepo(committed, staged);
  try {
    const res = spawnSync(process.execPath, [GUARD, dir], { cwd: dir, encoding: 'utf-8' });
    return { status: res.status, result: JSON.parse(res.stdout), stdout: res.stdout };
  } finally {
    teardown(dir);
  }
}

describe('check_ui_reuse in a monorepo checks only React packages', () => {
  it('a library without react that renders an HTML string is not flagged', () => {
    const res = runGuard({ 'packages/lib/src/page.ts': HTML_STRING });
    assert.strictEqual(res.status, 0, res.stdout);
    assert.deepStrictEqual(res.result.data.violations, {}, res.stdout);
    assert.strictEqual(res.result.skipped, true, res.stdout);
    assert.match(res.result.data.message, /React package/, res.stdout);
  });

  it('a raw <button> in the Next.js part is still flagged', () => {
    const res = runGuard({ 'apps/web/src/Save.tsx': RAW_BUTTON });
    assert.ok(res.result.data.violations['apps/web/src/Save.tsx'], res.stdout);
  });

  it('a raw <button> in a React part without next is still flagged', () => {
    const res = runGuard({ 'apps/spa/src/Save.jsx': RAW_BUTTON });
    assert.ok(res.result.data.violations['apps/spa/src/Save.jsx'], res.stdout);
  });

  it('only the React part is flagged when both change', () => {
    const res = runGuard({ 'apps/web/src/Save.tsx': RAW_BUTTON, 'packages/lib/src/page.ts': HTML_STRING });
    assert.deepStrictEqual(Object.keys(res.result.data.violations), ['apps/web/src/Save.tsx'], res.stdout);
  });

  it('a file with no package.json above it is checked as before', () => {
    const res = runGuard({ 'src/Save.jsx': RAW_BUTTON }, { 'README.md': '# repo\n' });
    assert.ok(res.result.data.violations['src/Save.jsx'], res.stdout);
  });
});
