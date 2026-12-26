/**
 * check_ui_reuse and check_responsive leave out what is only text: a match
 * that starts in a comment (every rule) or in a string, template or regex
 * literal (the rules about tags and attributes) is not reported, and anything
 * else is reported as before. Class names live in strings, so raw-colors and
 * responsive-fixed-width still read literals. The scanner is maskJsx,
 * maskMarkup and maskCss (tools/_jscode.js).
 */
const { describe, it } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { createGitRepo, createTmpProject, stageFiles, teardown, git } = require('./helpers');
const { autoDetectStack } = require('../src/detector');
const { generateHarness } = require('../src/generator');
const { updateHarness } = require('../src/updater');
const jscode = require('../tools/_jscode');

const ROOT = path.resolve(__dirname, '..');
const GUARDS = [require('../tools/check_ui_reuse'), require('../tools/check_responsive')];
const NEXT = { 'package.json': `${JSON.stringify({ dependencies: { next: '^15.0.0' } })}\n` };
const lines = (...rows) => `${rows.join('\n')}\n`;

/** Violations of both guards for the staged files, in order. */
async function violations(staged) {
  const dir = createGitRepo(NEXT, staged);
  try {
    const found = [];
    for (const guard of GUARDS) found.push(...Object.values((await guard(dir)).data.violations).flat());
    return found;
  } finally {
    teardown(dir);
  }
}
/** The same as "rule@line" (check_ui_reuse reports line 0). */
const findings = async (staged) => (await violations(staged)).map((v) => `${v.rule}@${v.lineNo}`);

// One line that breaks every rule of the two guards.
const TEXT = "<button className='h-3 w-3'>x</button><select></select><input name='a' /><meta name='viewport' content='user-scalable=no' /><p style={{ width: '900px' }} className='w-[900px] bg-red-500'>x</p>";
const UI_RULES = ['raw-button', 'raw-select', 'raw-input', 'raw-colors', 'inline-styles'];
const RESPONSIVE_RULES = ['responsive-fixed-width', 'inline-fixed-width', 'a11y-viewport-scalable', 'mobile-touch-target'];
const all = (line) => [...UI_RULES.map((r) => `${r}@0`), ...RESPONSIVE_RULES.map((r) => `${r}@${line}`)];

describe('what is only text is not reported', () => {
  it('the reported files: hints in a comment, a regex and a string', async () => {
    assert.deepStrictEqual(await findings({
      'src/x/Hint.tsx': lines(
        '/** Use this instead of a raw <button> or <input>. */',
        'export const hasButton = (html: string) => /<button[^>]*>/.test(html);',
        "export const sample = '<select><option>a</option></select>';",
      ),
      'src/x/Doc.tsx': lines(
        '/**',
        ' * Not className="w-[900px]" and not style={{ width: \'1200px\' }}.',
        ' */',
        'export const Doc = () => <p>ok</p>;',
      ),
    }), []);
  });

  const COMMENTS = {
    'a JSDoc comment': `/**\n * ${TEXT}\n */\nexport const a = 1;`,
    'a line comment': `// ${TEXT}\nexport const a = 1; // ${TEXT}`,
    'a JSX comment': `export const A = () => <p>{/* ${TEXT} */}ok</p>;`,
    'a comment between attributes': `export const A = () => <p\n  // ${TEXT}\n  /* ${TEXT} */\n  id="a">ok</p>;`,
    'a comment in a template expression': `export const a = \`\${b /* ${TEXT} */}\`;`,
  };
  for (const [name, source] of Object.entries(COMMENTS)) {
    it(`${name}: no rule reports it`, async () => {
      assert.deepStrictEqual(await findings({ 'src/A.tsx': `${source}\n` }), []);
    });
  }

  const LITERALS = {
    'a double-quoted string': `export const a = "${TEXT}";`,
    'a single-quoted string': `export const a = '${TEXT.replace(/'/g, "\\'")}';`,
    'a template literal': `export const a = \`${TEXT}\${b}${TEXT}\`;`,
    'a string inside a template expression': `export const a = \`\${wrap("${TEXT}")}\`;`,
    'a regex literal': `export const a = /${TEXT.replace(/\//g, '\\/')}/i.test(b);`,
    'an attribute string': `export const A = () => <p title="${TEXT}">ok</p>;`,
    'a string in an attribute expression': `export const A = () => <p title={"${TEXT}"}>ok</p>;`,
    'a string child': `export const A = () => <p>{"${TEXT}"}</p>;`,
  };
  for (const [name, source] of Object.entries(LITERALS)) {
    it(`${name}: only the class name rules report it`, async () => {
      const found = await findings({ 'src/A.tsx': `${source}\n` });
      assert.deepStrictEqual([...new Set(found)], ['raw-colors@0', 'responsive-fixed-width@1']);
    });
  }

  it('the classes and the zoom setting of a rendered tag do not count when they are in a comment', async () => {
    assert.deepStrictEqual(await findings({
      'src/A.jsx': lines(
        'export const A = () => (',
        '  <head>',
        '    <meta name="viewport" content="width=device-width" />{/* never user-scalable=no */}',
        '    <Slot as={<button className="btn-icon" />} />{/* was h-3 w-3 */}',
        '  </head>',
        ');',
      ),
    }), []);
  });
});

describe('what is rendered is still reported', () => {
  const REAL = {
    'raw-button': '<button onClick={go}>Go</button>',
    'raw-select': '<select value={v}></select>',
    'raw-input': '<input name="a" />',
    'raw-colors': '<p className="bg-red-500">x</p>',
    'inline-styles': '<p style={{ color: v }}>x</p>',
    'responsive-fixed-width': '<p className="w-[900px]">x</p>',
    'inline-fixed-width': "<Box style={{ width: '900px' }} />",
    'a11y-viewport-scalable': '<meta name="viewport" content="width=device-width, maximum-scale=1" />',
    'mobile-touch-target': '<button className="btn-icon h-3">x</button>',
  };
  for (const [rule, tag] of Object.entries(REAL)) {
    const expected = rule === 'inline-fixed-width' ? ['inline-styles@0', `${rule}@6`]
      : [`${rule}@${RESPONSIVE_RULES.includes(rule) ? 6 : 0}`];

    it(`${rule}: after the same text in comments, an apostrophe and a URL`, async () => {
      assert.deepStrictEqual(await findings({
        'src/A.tsx': lines(
          `/** ${TEXT} */`,
          'export const A = ({ go, v }) => (',
          '  <>',
          `    {/* ${TEXT} */}`,
          "    <p>Don't open https://x.dev/*.html</p>",
          `    ${tag}{/* ${TEXT} */}`,
          '  </>',
          ');',
        ),
      }), expected);
    });

    it(`${rule}: in a file the scanner cannot read`, async () => {
      assert.deepStrictEqual(await findings({
        'src/A.tsx': lines(
          '// The <div> below never closes.',
          'export const A = ({ go, v }) => (',
          '  <>',
          '    <div>',
          "    <p>Don't</p>",
          `    ${tag}`,
          '  </>',
          ');',
        ),
      }), expected);
    });
  }

  it('a file the scanner cannot read is checked whole, comments and literals included', async () => {
    assert.deepStrictEqual(await findings({ 'src/A.tsx': `// ${TEXT}\nexport const A = () => <div>;\n` }), all(1));
    assert.deepStrictEqual(await findings({ 'src/A.tsx': `const a = "${TEXT}";\nexport const A = () => <div>;\n` }), all(1));
  });

  it('a tag inside a template expression is rendered', async () => {
    const tags = TEXT.replace('<select></select>', '');
    assert.deepStrictEqual(await findings({
      'src/A.tsx': `export const a = \`<select>\${html(<>${tags}</>)}\`;\n`,
    }), all(1).filter((finding) => finding !== 'raw-select@0'));
  });

  it('class names are read wherever they are written', async () => {
    const found = await violations({
      'src/A.tsx': lines(
        '// bg-blue-500 w-[1000px]',
        "const box = cva('bg-red-500 w-[900px]');",
        'const WIDE = `text-sky-700 min-w-[700px]`;',
        'export const A = () => <p className="border-gray-200 w-[800px] md:w-[900px] w-[320px]">x</p>;',
      ),
    });
    assert.deepStrictEqual(found.map((v) => `${v.rule}@${v.lineNo}`), [
      'raw-colors@0', 'responsive-fixed-width@2', 'responsive-fixed-width@3', 'responsive-fixed-width@4',
    ]);
    assert.match(found[0].message, /\(bg-red-500, text-sky-700, border-gray-200\)/);
  });

  it('line numbers count the lines of comments and templates, with CRLF too', async () => {
    const source = lines(
      '/*',
      ' * w-[900px]',
      ' */',
      'const a = `',
      '  <button class="h-3">',
      '  w-[901px]',
      '`;',
      'export const A = () => <p className="w-[902px]">it\'s</p>; // w-[903px]',
      'export const B = () => <p className="w-[904px]">x</p>;',
    );
    const expected = ['responsive-fixed-width@6', 'responsive-fixed-width@8', 'responsive-fixed-width@9'];
    assert.deepStrictEqual(await findings({ 'src/A.tsx': source }), expected);
    assert.deepStrictEqual(await findings({ 'src/A.tsx': source.replace(/\n/g, '\r\n') }), expected);
  });

  it('an exemption in a comment or a string still exempts', async () => {
    assert.deepStrictEqual(await findings({
      'src/A.tsx': lines(
        'export const A = () => (',
        '  <>',
        '    <p className="w-[900px]">x</p>{/* max-w-full */}',
        '    <p className="w-[900px]" title="overflow-auto">x</p>',
        '    <button /* className="btn-icon" */ data-size="h-3">x</button>{/* p-2 */}',
        '    <input name="a" />{/* type="hidden" */}',
        '  </>',
        ');',
      ),
    }), []);
    assert.deepStrictEqual(await findings({
      'src/B.tsx': "// import { Button } from '@/components/ui/button';\nexport const B = () => <button>x</button>;\n",
    }), []);
  });
});

describe('check_responsive reads markup and CSS', () => {
  it('comments of markup files are not reported', async () => {
    const script = `<script>\n  // ${TEXT}\n  /* ${TEXT} */\n</script>`;
    const style = `<style>\n  /* ${TEXT}\n     w-[900px] */\n</style>`;
    assert.deepStrictEqual(await findings({
      'index.html': `<!doctype html>\n<!-- ${TEXT}\n ${TEXT} -->\n<p>it's</p>\n${script}\n${style}\n`,
      'src/App.vue': `<template><p>it's</p><!-- ${TEXT} --></template>\n${script}\n${style}\n`,
      'src/pages/index.astro': `---\n// ${TEXT}\n/* ${TEXT} */\n---\n<p>it's</p>{/* ${TEXT} */}\n${script}\n${style}\n`,
    }), []);
  });

  it('strings of a script or the frontmatter: only the class name rule reports them', async () => {
    assert.deepStrictEqual(await findings({ 'src/App.vue': `<script>\nconst a = "${TEXT}";\n</script>\n` }), ['responsive-fixed-width@2']);
    assert.deepStrictEqual(await findings({ 'src/A.astro': `---\nconst a = "${TEXT}";\n---\n<p>x</p>\n` }), ['responsive-fixed-width@2']);
  });

  it('what is rendered is reported on its line', async () => {
    const markup = lines(`<!-- ${TEXT}`, '-->', "<p>it's</p>", TEXT, '<style>', '  /* w-[900px] */ .a { @apply w-[900px]; }', '</style>');
    const expected = [...RESPONSIVE_RULES.map((r) => `${r}@4`), 'responsive-fixed-width@6'];
    for (const file of ['index.html', 'src/App.vue', 'src/A.astro']) {
      assert.deepStrictEqual(await findings({ [file]: markup }), expected, file);
    }
    assert.deepStrictEqual(await findings({ 'src/B.astro': `---\nconst a = 1; // it's\n---\n${TEXT}\n` }), RESPONSIVE_RULES.map((r) => `${r}@4`));
  });

  // «: the w-[900px] that follows is reported; any other is in a comment.
  const CSS = {
    'comments before, after and across lines': '/* w-[900px] */\n.a { @apply «w-[900px]; } /* w-[900px]\n w-[900px] */ .b { @apply «w-[900px]; }\n',
    'an unquoted url': '.a { background: url(https://x.dev/*.png); }\n.b { @apply «w-[900px]; } /* w-[900px] */\n',
    'an unquoted url with spaces and an escape': '.a { background: URL( a\\)/*.png ); }\n.b { @apply «w-[900px]; } /* w-[900px] */\n',
    'a quoted url': '.a { background: url("a)/*.png"); }\n.b { @apply «w-[900px]; } /* w-[900px] */\n',
    'strings': `.a::before { content: "/*"; }\n.b::before { content: '\\'/*'; }\n.c { @apply «w-[900px]; } /* it's w-[900px] */\n`,
    'a string that is not a literal here': '.a { --size: "«w-[900px]"; } /* " w-[900px] */\n',
    'a string over two lines': '.a::before { content: "a\\\r\n/*"; }\n.b { @apply «w-[900px]; } /* w-[900px] */\n',
    'a string that does not end on its line': '.a::before { content: "a; }\n/* w-[900px] */ .b { @apply «w-[900px]; }\n',
    'an SCSS line comment is read as before': "// don't match src/*.css «w-[900px]\n.b { @apply «w-[900px]; } /* w-[900px] */\n",
    'short comments': '/**/.a { @apply «w-[900px]; }/*/ w-[900px] */\n.b { @apply «w-[900px]; }\n',
    'a comment that never ends': '/* w-[900px] */ .a { @apply «w-[900px]; }\n/* «w-[900px]\n',
  };
  for (const [name, css] of Object.entries(CSS)) {
    it(`CSS: ${name}`, async () => {
      const expected = css.split('\n').flatMap((line, i) => [...line.matchAll(/«/g)].map(() => `responsive-fixed-width@${i + 1}`));
      const clean = css.replace(/«/g, '');
      assert.deepStrictEqual(await findings({ 'src/a.css': clean }), expected);
      assert.deepStrictEqual(await findings({ 'src/App.vue': `<style>${clean}</style>\n` }), expected);
    });
  }
});

describe('maskJsx', () => {
  const SOURCE = [
    '// a',
    'const b = "c" + \'d\\\'\' + `e${f /* g */}h` + /[i/]/g; /* j',
    'k */ const L = <p id="m" n={"o"}>it\'s // p {/* q */}</p>;',
  ].join('\r\n');

  it('code: comments are blanked; masked: the contents of literals too', () => {
    const { code, masked } = jscode.maskJsx(SOURCE);
    assert.deepStrictEqual(code.split('\r\n'), [
      '    ',
      'const b = "c" + \'d\\\'\' + `e${f        }h` + /[i/]/g;     ',
      '     const L = <p id="m" n={"o"}>it\'s // p {       }</p>;',
    ]);
    assert.deepStrictEqual(masked.split('\r\n'), [
      '    ',
      'const b = " " + \'   \' + ` ${f        } ` + /    /g;     ',
      '     const L = <p id=" " n={" "}>it\'s // p {       }</p>;',
    ]);
  });

  it('a source it cannot read: both are the source', () => {
    for (const source of ['// a\nconst A = <div>;\n', 'const a = "b;\n', '`${'.repeat(60000)]) {
      assert.deepStrictEqual(jscode.maskJsx(source), { code: source, masked: source });
    }
  });

  it('keeps the length and the line breaks of every source', () => {
    const files = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === 'dist') continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(?:[cm]?[jt]sx?|astro|vue|html|css)$/.test(entry.name)) files.push(full);
      }
    };
    for (const dir of ['website/src', 'test', 'src', 'tools']) walk(path.join(ROOT, dir));
    assert.ok(files.length > 100);
    const breaks = (text) => [...text.matchAll(/[\r\n]/g)].map((m) => m.index);
    for (const file of files) {
      const source = fs.readFileSync(file, 'utf-8');
      const { code, masked } = jscode.maskJsx(source);
      const markup = jscode.maskMarkup(source, { astro: true, maskScript: (s) => jscode.maskJsx(s).masked, maskStyle: jscode.maskCss });
      for (const text of [code, masked, markup, jscode.maskCss(source)]) {
        assert.strictEqual(text.length, source.length, file);
        assert.deepStrictEqual(breaks(text), breaks(source), file);
      }
    }
  });
});

describe('large sources: under 2 s', () => {
  const under2s = async (staged) => {
    const dir = createGitRepo(NEXT, staged);
    try {
      for (const guard of GUARDS) {
        const start = process.hrtime.bigint();
        await guard(dir);
        const ms = Number(process.hrtime.bigint() - start) / 1e6;
        assert.ok(ms < 2000, `${guard.name}: ${Math.round(ms)} ms`);
      }
    } finally {
      teardown(dir);
    }
  };
  const LARGE = {
    'a component that repeats the text in comments': { 'src/A.tsx': `export const A = () => <div>\n${`  <p>It's {b ? <i>c</i> : \`d \${e}\`}{/* ${TEXT} */}</p>\n`.repeat(1000)}</div>;\n` },
    'unclosed tags in a comment': { 'src/A.tsx': `// ${'<button <input '.repeat(15000)}\n` },
    'comments, strings and urls that never end': { 'src/a.css': '/*'.repeat(100000), 'src/b.css': '"\\'.repeat(100000), 'src/c.css': 'url(a'.repeat(40000), 'src/d.css': 'url( '.repeat(40000), 'src/e.css': `url(${' '.repeat(200000)}` },
  };
  for (const [name, staged] of Object.entries(LARGE)) it(name, () => under2s(staged));
});

describe('scope and messages', () => {
  it('test and generated files are not checked', async () => {
    const source = `export const A = () => <>${TEXT}</>;\n`;
    assert.deepStrictEqual(await findings({
      'src/a.test.tsx': source, 'src/__mocks__/b.jsx': source, 'src/__tests__/c.tsx': source, 'src/d.generated.tsx': source, 'tests/e.js': source,
    }), []);
    assert.deepStrictEqual(await findings({ 'src/a.tsx': source }), all(1));
  });

  it('the messages about inline styles name no framework', async () => {
    const found = await violations({ 'src/A.tsx': "export const A = () => <p style={{ width: '900px' }}>x</p>;\n" });
    assert.deepStrictEqual(found.map((v) => [v.rule, v.message]), [
      ['inline-styles', "Inline styles detected — prefer the project's classes and design tokens for consistency"],
      ['inline-fixed-width', 'Hardcoded inline style width breaks mobile responsiveness. Use responsive CSS classes.'],
    ]);
  });
});

// ── Installed projects ───────────────────────────────────────────────────────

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

function project(files) {
  const dir = createTmpProject(files);
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.email', 'test@test.com');
  git(dir, 'config', 'user.name', 'Test');
  git(dir, 'config', 'commit.gpgsign', 'false');
  quietly(() => generateHarness(dir, autoDetectStack(dir)));
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '--no-verify', '-m', 'install');
  return dir;
}

describe('the scanner is installed with each of the two guards', () => {
  for (const guard of ['check_ui_reuse', 'check_responsive']) {
    it(`update --add-guards ${guard}, in a project without it`, () => {
      const dir = project({ 'go.mod': 'module example.com/app\n' });
      try {
        assert.ok(!fs.existsSync(path.join(dir, 'tools', '_jscode.js')));
        quietly(() => updateHarness(dir, { addGuards: [guard] }));
        assert.ok(fs.existsSync(path.join(dir, 'tools', '_jscode.js')));
        stageFiles(dir, { 'src/A.tsx': `/** ${TEXT} */\nexport const A = () => <p style={{ width: '900px' }}>it's</p>;\n` });
        const res = spawnSync(process.execPath, [`tools/${guard}.js`], { cwd: dir, encoding: 'utf-8' });
        assert.strictEqual(res.stderr, '');
        const rules = JSON.parse(res.stdout).data.violations['src/A.tsx'].map((v) => v.rule);
        assert.deepStrictEqual(rules, [guard === 'check_ui_reuse' ? 'inline-styles' : 'inline-fixed-width']);
      } finally {
        teardown(dir);
      }
    });
  }
});
