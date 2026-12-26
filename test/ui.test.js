const { describe, it } = require('node:test');
const assert = require('node:assert');
const { promptOptions, colors, printBanner, printBox, printSuccess } = require('../src/ui');

describe('the installation summary fits the terminal', () => {
  const guards = ['scan_secrets', 'check_a11y', 'check_responsive', 'check_seo', 'check_ui_reuse', 'check_architecture',
    'check_performance', 'verify_tdd', 'check_custom'];
  const target = `/home/someone/${'a-long-folder-name/'.repeat(5)}project`;

  /** What printSuccess writes on a terminal of that width, without colors. */
  function summary(columns) {
    const { write, columns: before } = process.stdout;
    let out = '';
    process.stdout.write = (chunk) => { out += chunk; return true; };
    process.stdout.columns = columns;
    try {
      printSuccess(target, { file: '.githooks/pre-commit', active: true }, {}, guards);
    } finally {
      process.stdout.write = write;
      process.stdout.columns = before;
    }
    return out.replace(/\x1b\[[0-9;]*m/g, '');
  }

  for (const columns of [60, 90]) {
    it(`no line is wider than ${columns} columns and no text is lost`, () => {
      const out = summary(columns);
      const wide = out.split('\n').filter((line) => line.length > columns);
      assert.deepStrictEqual(wide, []);
      for (const guard of guards) assert.ok(out.includes(guard), `${guard} is in the summary`);
      assert.ok(out.replace(/[\s│]/g, '').includes(target), 'the whole target path is in the summary');
    });
  }

  it('without a terminal width the lines are left whole', () => {
    const out = summary(undefined);
    assert.ok(out.includes(guards.join(', ')));
    assert.ok(out.includes(target));
  });
});

describe('UI & Prompts (@clack/prompts integration)', () => {
  const dummyDetected = {
    projectType: 'frontend',
    framework: 'Next.js',
    styling: 'Tailwind CSS',
    uiLibrary: 'shadcn/ui',
    testRunner: 'Vitest',
    gitHooks: 'husky'
  };

  it('exports expected UI helper functions and color palette', () => {
    assert.strictEqual(typeof promptOptions, 'function');
    assert.strictEqual(typeof printBanner, 'function');
    assert.strictEqual(typeof printBox, 'function');
    assert.strictEqual(typeof printSuccess, 'function');
    assert.ok(colors.cyan);
    assert.ok(colors.emerald);
  });

  it('promptOptions resolves detected config automatically in non-interactive mode', async () => {
    // When stdin is not a TTY (like in test environments)
    const originalIsTTY = process.stdin.isTTY;
    process.stdin.isTTY = false;

    try {
      const result = await promptOptions({ ...dummyDetected });
      assert.deepStrictEqual(result.projectType, 'frontend');
      assert.deepStrictEqual(result.framework, 'Next.js');
    } finally {
      process.stdin.isTTY = originalIsTTY;
    }
  });

  it('promptOptions resolves immediately when --yes or -y flag is present', async () => {
    const originalArgv = process.argv;
    process.argv = [...originalArgv, '--yes'];

    try {
      const result = await promptOptions({ ...dummyDetected });
      assert.deepStrictEqual(result.projectType, 'frontend');
    } finally {
      process.argv = originalArgv;
    }
  });
});
