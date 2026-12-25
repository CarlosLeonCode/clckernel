/**
 * Tailwind, and its version, are stated only from what package.json declares:
 * the detected `styling` and the design token line of AGENTS.md section 2, for
 * a single stack, for each part of a monorepo and after an update.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { createTmpProject, teardown, git } = require('./helpers');
const { autoDetectStack } = require('../src/detector');
const { generateHarness } = require('../src/generator');
const { updateHarness } = require('../src/updater');

const NONE = 'CSS (no Tailwind detected)';
const NO_TAILWIND_LINE = "- Design token protocol: use the project's design tokens, not fixed values (agent-enforced; not checked by a guard)";
const REGISTRY = 'tools/.clckernel-managed.json';
const pkg = (obj) => `${JSON.stringify(obj, null, 2)}\n`;
const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');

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
const read = (dir, rel = 'AGENTS.md') => fs.readFileSync(path.join(dir, rel), 'utf-8');
const write = (dir, rel, content) => fs.writeFileSync(path.join(dir, rel), content);
const exists = (dir, rel) => fs.existsSync(path.join(dir, rel));
/** The lines of a document about Tailwind or design tokens. */
const tokenLines = (text) => text.split('\n').filter((l) => /tailwind|design token/i.test(l));

function withProject(files, fn) {
  const dir = createTmpProject(files);
  try {
    git(dir, 'init', '-q');
    return fn(dir);
  } finally {
    teardown(dir);
  }
}
const install = (dir) => {
  const config = autoDetectStack(dir);
  quietly(() => generateHarness(dir, config));
  return config;
};

/** The Tailwind line of each adapter for a version (' v4', ' v3' or ''). */
const STACKS = {
  'Next.js': {
    dependency: { next: '^15.0.0' },
    line: (v) => `- Tailwind${v} Semantic Design Token Guard (bg-primary, text-muted-foreground)`,
  },
  Astro: {
    dependency: { astro: '^5.0.0' },
    line: (v) => `- Tailwind${v} Semantic Design Token protocol (agent-enforced; not checked by a guard)`,
  },
};

/** What package.json declares -> the version stated, null when Tailwind is not declared. */
const DECLARED = {
  'no Tailwind': [{}, null],
  'tailwindcss ^3.4.1': [{ dependencies: { tailwindcss: '^3.4.1' } }, ' v3'],
  'tailwindcss ^4.0.0': [{ dependencies: { tailwindcss: '^4.0.0' } }, ' v4'],
  'tailwindcss ^4 in devDependencies': [{ devDependencies: { tailwindcss: '^4' } }, ' v4'],
  'tailwindcss >=3.0 <5': [{ devDependencies: { tailwindcss: '>=3.0 <5' } }, ' v3'],
  'an npm: alias': [{ devDependencies: { tailwindcss: 'npm:@acme/tw2@^3.4.0' } }, ' v3'],
  'workspace:^4.1.0': [{ devDependencies: { tailwindcss: 'workspace:^4.1.0' } }, ' v4'],
  '@tailwindcss/vite only': [{ devDependencies: { '@tailwindcss/vite': '^4.0.9' } }, ' v4'],
  '@tailwindcss/postcss with tailwindcss latest': [{ devDependencies: { '@tailwindcss/postcss': 'latest', tailwindcss: 'latest' } }, ' v4'],
  '@tailwindcss/typography only': [{ devDependencies: { '@tailwindcss/typography': '^0.5.0' } }, ''],
  'tailwindcss latest': [{ dependencies: { tailwindcss: 'latest' } }, ''],
  'tailwindcss workspace:*': [{ dependencies: { tailwindcss: 'workspace:*' } }, ''],
  'tailwindcss catalog:': [{ dependencies: { tailwindcss: 'catalog:' } }, ''],
  'a number that is not a version': [{ dependencies: { tailwindcss: 'file:../tailwind-2024' } }, ''],
  'peerDependencies only': [{ peerDependencies: { tailwindcss: '^4.0.0' } }, null],
  'a package that only sounds like it': [{ dependencies: { 'tailwind-merge': '^2.0.0', 'prettier-plugin-tailwindcss': '1' } }, null],
};

for (const [stack, { dependency, line }] of Object.entries(STACKS)) {
  describe(`Tailwind detection: ${stack}`, () => {
    for (const [name, [declared, version]] of Object.entries(DECLARED)) {
      it(`${name} => ${version === null ? 'not named' : `Tailwind${version}`}`, () => {
        const manifest = { name: 'web', ...declared, dependencies: { ...dependency, ...declared.dependencies } };
        withProject({ 'package.json': pkg(manifest) }, (dir) => {
          const config = install(dir);
          assert.strictEqual(config.styling, version === null ? NONE : `Tailwind CSS${version}`);
          assert.strictEqual(config.uiLibrary, 'Component Primitives');
          assert.deepStrictEqual(tokenLines(read(dir)), [version === null ? NO_TAILWIND_LINE : line(version)]);
        });
      });
    }
  });
}

describe('Tailwind detection: unreadable or odd package.json', () => {
  it('malformed JSON is not detected and does not fail', () => {
    withProject({ 'astro.config.mjs': 'export default {};\n', 'package.json': '{ "dependencies": { "tailwindcss": "^4.0.0", }\n' }, (dir) => {
      assert.strictEqual(install(dir).styling, NONE);
      assert.deepStrictEqual(tokenLines(read(dir)), [NO_TAILWIND_LINE]);
    });
  });

  it('values that are not strings or objects give no version', () => {
    withProject({ 'package.json': pkg({ dependencies: { next: '15', tailwindcss: null }, devDependencies: ['tailwindcss'] }) }, (dir) => {
      assert.strictEqual(autoDetectStack(dir).styling, 'Tailwind CSS');
    });
  });

  it('a backend stack keeps N/A', () => {
    withProject({ 'go.mod': 'module example.com\n', 'package.json': pkg({ devDependencies: { tailwindcss: '^4' } }) }, (dir) => {
      assert.strictEqual(autoDetectStack(dir).styling, 'N/A');
    });
  });

  it('an adapter asked without a styling assumes no Tailwind', () => {
    for (const { name } of [{ name: 'nextjs' }, { name: 'astro' }]) {
      const lines = new (require(`../src/adapters/${name}`))().getSafeguards();
      assert.ok(lines.includes(NO_TAILWIND_LINE.slice(2)), name);
      assert.ok(!lines.some((l) => /tailwind/i.test(l)), name);
    }
  });
});

describe('Tailwind detection: parts of a monorepo', () => {
  const mono = ({ root = {}, web = {}, site = null }) => ({
    'package.json': pkg({ name: 'mono', private: true, workspaces: ['apps/*'], ...root }),
    'apps/api/requirements.txt': 'fastapi\n',
    'apps/web/package.json': pkg({ name: 'web', dependencies: { next: '^15.0.0' }, ...web }),
    ...(site ? { 'apps/site/package.json': pkg({ name: 'site', dependencies: { astro: '^5.0.0' }, ...site }) } : {}),
  });
  const styles = (config) => Object.fromEntries(config.parts.map((p) => [p.dir, p.styling]));

  it("a part's own package.json wins over the root's", () => {
    withProject(mono({ root: { devDependencies: { tailwindcss: '^4.0.0' } }, web: { devDependencies: { tailwindcss: '^3.4.0' } } }), (dir) => {
      const config = install(dir);
      assert.deepStrictEqual(styles(config), { 'apps/api': 'N/A', 'apps/web': 'Tailwind CSS v3' });
      assert.strictEqual(config.styling, 'Tailwind CSS v3');
      assert.deepStrictEqual(tokenLines(read(dir)), [STACKS['Next.js'].line(' v3')]);
    });
  });

  it("a part that declares none uses the root's (hoisted tooling)", () => {
    withProject(mono({ root: { devDependencies: { '@tailwindcss/postcss': '^4.0.0' } } }), (dir) => {
      const config = install(dir);
      assert.deepStrictEqual(styles(config), { 'apps/api': 'N/A', 'apps/web': 'Tailwind CSS v4' });
      assert.deepStrictEqual(tokenLines(read(dir)), [STACKS['Next.js'].line(' v4')]);
    });
  });

  it('two frontend parts that differ: each section says its own, the summary names both', () => {
    withProject(mono({ web: { devDependencies: { tailwindcss: '^4.0.0' } }, site: {} }), (dir) => {
      const config = install(dir);
      assert.deepStrictEqual(styles(config), { 'apps/api': 'N/A', 'apps/site': NONE, 'apps/web': 'Tailwind CSS v4' });
      assert.strictEqual(config.styling, `apps/site: ${NONE}, apps/web: Tailwind CSS v4`);
      const text = read(dir);
      assert.deepStrictEqual(tokenLines(text), [NO_TAILWIND_LINE, STACKS['Next.js'].line(' v4')]);
      assert.ok(text.indexOf('`apps/site`', text.indexOf('## 2.')) < text.indexOf(NO_TAILWIND_LINE));
    });
  });

  it('no frontend part: N/A', () => {
    withProject({ 'apps/api/requirements.txt': 'fastapi\n', 'package.json': pkg({ devDependencies: { tailwindcss: '4' } }) }, (dir) => {
      assert.strictEqual(autoDetectStack(dir).styling, 'N/A');
    });
  });
});

describe('Tailwind detection: update of a project installed before', () => {
  const HEADING = '## 2. Core AI Safeguards (Next.js (App Router))';
  const OLD_LINE = STACKS['Next.js'].line(' v4');

  /** The project as an earlier release left it: the Tailwind line in section 2, its hash in the registry. */
  const installedBefore = (dir) => {
    install(dir);
    const text = read(dir).replace(NO_TAILWIND_LINE, OLD_LINE);
    write(dir, 'AGENTS.md', text);
    const start = text.indexOf(HEADING);
    const section = text.slice(start, text.indexOf('\n## ', start) + 1).trimEnd();
    const registry = JSON.parse(read(dir, REGISTRY));
    assert.ok(registry.agentsSections[HEADING]);
    registry.agentsSections[HEADING] = sha(section);
    write(dir, REGISTRY, `${JSON.stringify(registry, null, 2)}\n`);
    return text;
  };
  const NEXT = { 'package.json': pkg({ name: 'web', dependencies: { next: '^15.0.0' } }) };

  it('an unedited section 2 loses the Tailwind line, and nothing else changes', () => {
    withProject(NEXT, (dir) => {
      const before = installedBefore(dir);
      assert.ok(before.includes(OLD_LINE));
      quietly(() => updateHarness(dir));
      assert.strictEqual(read(dir), before.replace(OLD_LINE, NO_TAILWIND_LINE));
      assert.ok(!exists(dir, 'AGENTS.md.clckernel-new'));
    });
  });

  it('an edited section 2 is kept; the corrected one goes to AGENTS.md.clckernel-new', () => {
    withProject(NEXT, (dir) => {
      const edited = installedBefore(dir).replace(OLD_LINE, `${OLD_LINE}\n- Our own rule`);
      write(dir, 'AGENTS.md', edited);
      quietly(() => updateHarness(dir));
      assert.strictEqual(read(dir), edited);
      assert.deepStrictEqual(tokenLines(read(dir, 'AGENTS.md.clckernel-new')), [NO_TAILWIND_LINE]);
    });
  });

  it('a project on Tailwind v4 sees no change', () => {
    withProject({ 'package.json': pkg({ name: 'web', dependencies: { next: '^15.0.0', tailwindcss: '^4.0.0' } }) }, (dir) => {
      install(dir);
      const before = read(dir);
      assert.ok(before.includes(OLD_LINE));
      quietly(() => updateHarness(dir));
      assert.strictEqual(read(dir), before);
    });
  });

  it('a project that adds Tailwind later gets its line on update', () => {
    withProject(NEXT, (dir) => {
      install(dir);
      write(dir, 'package.json', pkg({ name: 'web', dependencies: { next: '^15.0.0', tailwindcss: '^4.0.0' } }));
      quietly(() => updateHarness(dir));
      assert.deepStrictEqual(tokenLines(read(dir)), [OLD_LINE]);
    });
  });
});
