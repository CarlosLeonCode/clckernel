/**
 * check_a11y, check_performance and check_seo read tags, not text that looks
 * like tags: a tag inside a comment, a string, a template or a regex literal
 * is not reported, and every tag rendered as JSX or markup still is. The
 * scanner behind them is maskTags / maskMarkup (tools/_jscode.js).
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
const GUARDS = {
  check_a11y: require('../tools/check_a11y'),
  check_performance: require('../tools/check_performance'),
  check_seo: require('../tools/check_seo'),
};
const NEXT = { 'package.json': `${JSON.stringify({ dependencies: { next: '^15.0.0' } })}\n` };
const lines = (...rows) => `${rows.join('\n')}\n`;

/** Findings per guard ("rule@line") for the staged files. */
async function findings(staged) {
  const dir = createGitRepo(NEXT, staged);
  try {
    const found = {};
    for (const [name, guard] of Object.entries(GUARDS)) {
      const { data } = await guard(dir);
      const list = Object.values(data.violations).flat().map((v) => `${v.rule}@${v.lineNo}`);
      if (list.length > 0) found[name] = list;
    }
    return found;
  } finally {
    teardown(dir);
  }
}

/** Offsets of every `<img`, `<input` and `<h1` in a text. */
const tagsIn = (text) => [...text.matchAll(/<(?:img|input|h1)\b/g)].map((m) => m.index);
/** Offsets of the text between «» markers, and the source without the markers. */
function marked(source) {
  const real = [];
  let clean = '';
  for (const ch of source) {
    if (ch === '«') real.push(clean.length);
    else clean += ch;
  }
  return { clean, real };
}

// A tag of every rule of the three guards.
const TAGS = '<img src=x><input type=text><h1>a</h1><h1>b</h1><a href=x target=\'_blank\'>x</a><meta name=\'geo.position\' content=\'bad\'><img class=hero>';

describe('a tag inside a literal or a comment is not reported', () => {
  it('the reported files: a regex in a test and a tag in a JSDoc comment', async () => {
    assert.deepStrictEqual(await findings({
      'src/render.test.tsx': lines(
        "import { render } from './render';",
        "it('has no raw image', () => {",
        '  expect(render()).not.toMatch(/<img[^>]*>/);',
        '});',
      ),
      'app/page.tsx': lines(
        '/**',
        ' * The hero owns the only <h1>; a section title is never an <h1>.',
        ' * No raw <img> here.',
        ' */',
        'export default function Page() { return <main><h1>Hi</h1></main>; }',
      ),
    }), {});
  });

  const LITERALS = {
    'a JSDoc comment': `/**\n * ${TAGS}\n */\nexport const a = 1;`,
    'a line comment': `// ${TAGS}\nexport const a = 1;`,
    'a JSX comment': `export const A = () => <p>{/* ${TAGS} */}ok</p>;`,
    'a comment between attributes': `export const A = () => <p\n  // ${TAGS}\n  /* ${TAGS} */\n  id="a">ok</p>;`,
    'a double-quoted string': `export const a = "${TAGS}";`,
    'a single-quoted string': `export const a = '${TAGS.replace(/'/g, "\\'")}';`,
    'a template literal': `export const a = \`\n${TAGS}\${b}${TAGS}\`;`,
    'a string inside a template expression': `export const a = \`\${wrap("${TAGS}")}\`;`,
    'a regex literal': `export const a = /${TAGS.replace(/\//g, '\\/')}/i.test(b);`,
    'an attribute string': `export const A = () => <p title="${TAGS}">ok</p>;`,
    'a string in an attribute expression': `export const A = () => <p title={"${TAGS}"} data-x={\`${TAGS}\`}>ok</p>;`,
    'a string child': `export const A = () => <p>{"${TAGS}"}</p>;`,
  };
  for (const [name, source] of Object.entries(LITERALS)) {
    it(name, async () => {
      assert.deepStrictEqual(await findings({ 'app/page.tsx': `${source}\n` }), {});
    });
  }

  it('markup files: HTML comments, scripts, styles and the Astro frontmatter', async () => {
    const script = `<script>\n  // ${TAGS}\n  const a = "${TAGS}";\n</script>`;
    assert.deepStrictEqual(await findings({
      'index.html': `<!doctype html>\n<!-- ${TAGS} -->\n<body><h1>Hi</h1></body>\n${script}\n`,
      'src/App.vue': `<template><h1>Hi</h1><!-- ${TAGS} --></template>\n${script}\n<style>/* ${TAGS} */</style>\n`,
      'src/pages/index.astro': `---\n// ${TAGS}\nconst a = "${TAGS}";\n---\n<h1>Hi</h1>{/* ${TAGS} */}\n${script}\n`,
    }), {});
  });
});

describe('a rendered tag is still reported', () => {
  // The four lines on which maskJs, which knows no JSX, hides the tag.
  const JSX = {
    'an apostrophe in text': "<p>Don't</p><img src=\"x\" />",
    'a closing tag before a slash': '<h1>A</h1><img src="a/b" />',
    'a URL in text': '<a>https://x.dev</a><img src="x" />',
    'an expression before />': '<Foo x={y} /><img src="x" />',
  };
  for (const [name, jsx] of Object.entries(JSX)) {
    it(`${name}: ${jsx}`, async () => {
      const found = await findings({ 'src/A.tsx': `export const A = () => (\n  <>\n    ${jsx}\n  </>\n);\n` });
      assert.deepStrictEqual(found, { check_a11y: ['img-alt@3'], check_performance: ['raw-img@0'] });
    });
  }

  it('markup files report what is rendered, on its line', async () => {
    const found = await findings({
      'index.html': '<!-- it\'s -->\n<h1>A</h1>\n<!-- a --><h1>B</h1>\n<script>const a = \'<h1>\';</script>\n<a href="https://x.dev" target="_blank">It\'s</a>\n',
      'src/pages/index.astro': '---\nconst a = "<h1>";\n---\n<p>Don\'t</p><h1>A</h1>\n<script src="a.js" />\n<p>It\'s</p><h1>B</h1>\n<meta name="geo.position" content="bad">\n<script>const b = 1;</script>\n',
    });
    assert.deepStrictEqual(found, { check_seo: ['seo-multiple-h1@1', 'seo-security-target-blank@5', 'seo-multiple-h1@1', 'geo-position-format@7'] });
  });

  it('words of the rules that are not tags are still read from the source as it is', async () => {
    const found = await findings({
      'src/A.tsx': lines(
        'export const A = () => (',
        '  <>',
        '    {/* hero */}<Image src="a.png" alt="a" />',
        '    <meta name="ICBM" content="bad" />',
        '    <Meta name="geo.position" content="bad" />',
        '    <a href="/x" target="_blank">x</a>',
        '  </>',
        ');',
      ),
    });
    assert.deepStrictEqual(found, { check_seo: ['cwv-lcp-priority@3', 'geo-icbm-format@4', 'geo-position-format@5', 'seo-security-target-blank@6'] });
  });

  it('rules that are not about tags keep reading the source', async () => {
    const uri = `data:image/png;base64,${'A'.repeat(1100)}`;
    assert.deepStrictEqual(await findings({
      'src/a.ts': "import _ from 'lodash';\nexport const a = _;\n",
      'src/index.ts': "export * from './a';\n",
      'src/B.tsx': `export const B = () => <Image src="${uri}" alt="b" />;\n`,
    }), { check_performance: ['data-uri@0', 'heavy-import@0', 'barrel-export@0'] });
  });

  it('a label and its input are matched whatever literal form the id has', async () => {
    assert.deepStrictEqual(await findings({
      'src/F.tsx': lines(
        'export const F = () => (',
        '  <form>',
        '    <label htmlFor={"name"}>What\'s your name</label><input id={"name"} />',
        "    <label htmlFor='mail'>Mail</label><input id=\"mail\" />",
        '    <label>{"</label>"}<input name="wrapped" /></label>',
        '    <div role={"button"} onClick={go}>Go</div>',
        '    <input id={"other"} />',
        '  </form>',
        ');',
      ),
    }), { check_a11y: ['role-button-keyboard@6', 'input-label@7'] });
  });
});

// «: the tag that follows is rendered; any other <img, <input or <h1 is text.
const SOURCES = {
  'nested ternaries and map': `const A = () => <ul>{a ? <li>it's «<img/></li> : b ? <b>«<img/></b> : null}{xs.map((x) => <li key={x}>{x.y / 2}«<img src={x / 2}/> // text</li>)}</ul>;`,
  fragments: `const A = () => <>«<h1>Don't</h1><>"«<img/></></>;`,
  'a fragment after return': `function A() { return <>\n  «<img/>\n</>; }`,
  'generic arrows and calls': `const f = <T,>(x: T) => "<img>";\nconst g = <T extends object>(x: T) => <p>it's «<img/></p>;\nconst [s] = useState<Foo>(); const h = <p>don't «<img/></p>;`,
  'type arguments on a component': `const A = <Foo<Bar> a="<img>">it's «<img/></Foo>; const B = <Foo<Bar<Baz>, "<img>"> />; const C = <p>«<img/></p>;`,
  comparisons: `if (a < b && c > d) { x = '<img>'; }\nif (a <b && c> d) { x = '<img>'; }\nconst A = i <n ? <p>it's «<img/></p> : '<img>';`,
  'casts in a .ts file': `const a = <Foo>bar; const b = <any>window; const c = <Foo[]>x; const d = '<img>'; // it's <img>\nconst e = <string | null>x; const f = \`<img>\`;`,
  'generics in types': `type F = <T>(x: T) => void;\ninterface G { <T>(x: T): T; m?<U>(x: U): U }\nconst a = "<img>"; const A = <F>it's «<img/></F>;`,
  'a template with expressions': "const a = `<img>${b ? `<img>${{ c: '}' }}` : <p>it's «<img/></p>}<img>`; const A = <p>`«<img/></p>;",
  'an element as an attribute value': `const A = <Foo icon=<b>it's «<img/></b> render={() => <i>don't «<img/></i>}>«<img/></Foo>;`,
  'attribute strings': `const A = <Foo a="it's" b='say "<img>"' c="C:\\" d="two\nlines <img>">«<img/></Foo>;`,
  'a > and a } in text': `const A = <p>a > b } it's «<img/></p>;`,
  'namespaced and hyphenated names': `const A = <my-element><svg:g xlink:href="<img>">it's «<img/></svg:g></my-element>;`,
  'a component of an object': `const A = <this.Row><ui.Row>it's «<img/></ui.Row></this.Row>;`,
  'regexes and divisions': `const a = b / c; const d = '<img>' + e / 2;\nconst f = /['"\`/<img>]/.test(x) / 2; const g = x ? /[/]<img>/ : 1;\nif (/<img>/.test(x)) /'<img>/.test(y);\nconst A = <p>it's «<img/></p>;`,
  'postfix operators before a division': `i++ / 2; const a = "/<img>"; x! / 2; const b = "/<img>"; const A = <p>it's «<img/></p>;`,
  'keywords used as names': `const a = x.return / 2; const b = '<img>/'; const c = x.default <y; const d = { of: 1, in: <p>it's «<img/></p> };`,
  'comments everywhere': `// it's <img>\nconst A = /* " <img> */ <p /* ' <img> */ id="a" // " <img>\n>// it's «<img/> /* «<img/> */{/* it's <img> */}{// " <img>\n}</p>;`,
  'a hashbang': `#!/usr/bin/env node it's <img>\nconst A = <p>it's «<img/></p>;`,
  'escaped quotes and line continuations': `const a = 'it\\'s <img>' + "a\\\n<img>" + 'b\\\\'; const A = <p>«<img/></p>;`,
  'lines ending in CRLF': `// it's <img>\r\nconst a = 'x\\\r\n<img>';\r\nconst A = (\r\n  <p>\r\n    it's «<img/>\r\n  </p>\r\n);\r\n`,
  'non-ASCII names and text': `const año = <Ñandú título="<img>">¿Qué? it's 🎉 «<img/></Ñandú>;`,
  'JSX after every expression position': `[<p>«<img/></p>, <p>«<img/></p>]; f(<p>«<img/></p>); x = !<p>«<img/></p>; y = a && <p>«<img/></p> || <p>«<img/></p>; export default <p>it's «<img/></p>;`,
  // Found by comparing with a real parser on generated sources.
  'JSX as the statement after a condition': `do { x++; } while (y)\n<p>it's «<img/></p>;\nif (a) <p>it's «<img/></p>;`,
  'JSX after throw and other words': `function f() { throw <p>it's «<img/></p>; }\nconst A = [...<p>it's «<img/></p>]; const b = '<img>';`,
  'of as a name': `const a = of / 2; const b = '<img>/'; for (const c of /'<img>/.exec(d)) { x = of! / c; y = '<img>'; }`,
  'a keyword as an attribute name': `const A = <Foo extends data-x>it's «<img/></Foo>; const B = <Foo const a="<img>" />;`,
  'spaces in a closing tag': `const A = <p>it's «<img/></p >; const f = <T,>(x: T) => '<img>'; const B = <Foo>it's «<img/></ Foo>;`,
  'a type parameter with the name of a component': `const f = <T,>(x: T) => <T>it's «<img/></T>; const g = <U extends Foo>(x: U) => '<img>';`,
  'shifts without spaces': `r|=(31&s)<<n,n+=5;while(32&s);t=a<<b;const c='<img>',d=1<<e;x=f>>>g;`,
  'an arrow body on its own line': `const A = () =>\n  // it's\n  <p>it's «<img/></p>;`,
};

describe('maskTags', () => {
  for (const [name, source] of Object.entries(SOURCES)) {
    it(`${name}: only the rendered tags are left`, () => {
      const { clean, real } = marked(source);
      const masked = jscode.maskTags(clean);
      assert.deepStrictEqual(tagsIn(masked), real, masked);
    });
  }

  it('comments are blanked; in literals only the < is; code, tags and text are untouched', () => {
    assert.strictEqual(
      jscode.maskTags(`/* a */ const a = "x<b" + /<c/ + \`<d\${e < f}\`; // g\nconst H = <p id={"x<y"} alt="k < l">m // n's {/* o */}</p>;`),
      `        const a = "x b" + / c/ + \` d\${e < f}\`;     \nconst H = <p id={"x y"} alt="k   l">m // n's {       }</p>;`,
    );
  });

  // The scanner cannot read these: the guards see the source as before.
  const UNREADABLE = {
    'an unclosed host tag': `const a = "<img>"; const A = <div>it's <img/>;\n`,
    'a void tag that is not closed': `const A = <p>it's <img src="x">\n<h1>a</h1></p>;\n`,
    'closing tags in the wrong order': `const A = <Foo><b>it's</Foo></b>; const B = <img/>;\n`,
    'an unclosed component with attributes': `const A = <Foo a="b">it's <img/>;\n`,
    'an unterminated string': `const a = 'it <img>\nconst A = <img/>;\n`,
    'an unterminated template': `const a = \`<img>;\nconst A = <img/>;\n`,
    'an unterminated comment': `const A = <img/>; /* <img>\n`,
    'unbalanced braces': `function A() { return <p>it's <img/></p>; \n`,
    'a stray closing brace': `} const a = "<img>"; const A = <img/>;\n`,
  };
  for (const [name, source] of Object.entries(UNREADABLE)) {
    it(`${name}: the source is returned as it is`, () => {
      assert.strictEqual(jscode.maskTags(source), source);
    });
  }

  it('an unbalanced file still reports the real tag, on its line', async () => {
    const found = await findings({ 'src/A.tsx': "export const A = () => (\n  <div>\n    <p>It's\n    <img src=\"x\" />\n  </div>\n);\n" });
    assert.deepStrictEqual(found, { check_a11y: ['img-alt@4'], check_performance: ['raw-img@0'] });
  });

  it('keeps the length and the line breaks of every source', () => {
    const files = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === 'dist') continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(?:[cm]?[jt]sx?|astro|vue|html)$/.test(entry.name)) files.push(full);
      }
    };
    for (const dir of ['website/src', 'test', 'src', 'tools']) walk(path.join(ROOT, dir));
    assert.ok(files.length > 100);
    const cases = [...files.map((file) => [file, fs.readFileSync(file, 'utf-8')]), ...Object.entries({ ...SOURCES, ...UNREADABLE })];
    const breaks = (text) => [...text.matchAll(/[\r\n]/g)].map((m) => m.index);
    for (const [name, source] of cases) {
      for (const masked of [jscode.maskTags(source), jscode.maskMarkup(source), jscode.maskMarkup(source, { astro: true })]) {
        assert.strictEqual(masked.length, source.length, name);
        assert.deepStrictEqual(breaks(masked), breaks(source), name);
      }
    }
  });

  it('reads the JavaScript of this repository (the source is not returned as it is)', () => {
    for (const file of ['test/tags_in_literals.test.js', 'test/check_a11y_tags.test.js', 'tools/check_seo.js', 'src/generator.js']) {
      const source = fs.readFileSync(path.join(ROOT, file), 'utf-8');
      assert.deepStrictEqual(tagsIn(jscode.maskTags(source)), [], file);
    }
  });

  const LARGE = {
    'a 200 KB component': `const A = () => <div>\n${"  <p className=\"a\">It's {b ? <i>c</i> : `d ${e}`} <img src={f / 2} /></p>\n".repeat(2800)}</div>;\n`,
    'nested unclosed tags': '<div>'.repeat(40000),
    'nested unclosed components in expressions': 'x = <A>{'.repeat(25000),
    'nested components in expressions before a long tail': `${'x = <A>{'.repeat(900)}${'a = b; '.repeat(28000)}</A>`,
    'unclosed components with their closing tags at the end': `${'x = <A>('.repeat(12000)}${'</B>'.repeat(20000)}`,
    'casts': 'function f() { return <Foo>bar; }\n'.repeat(6000),
    'attributes that never end': '<a b="'.repeat(33000),
    'open tags without an end': '<img '.repeat(40000),
    'open braces': '{'.repeat(200000),
    'open templates': '`${'.repeat(60000),
    'slashes that close no regex, on one line': `(/a${' ,[ / '.repeat(40000)}`,
    'casts with an open attribute': `${'x = <any a={'.repeat(1500)}${'a = b; '.repeat(28000)}`,
  };
  for (const [name, source] of Object.entries(LARGE)) {
    it(`${name}: under 2 s`, () => {
      const start = process.hrtime.bigint();
      const masked = jscode.maskTags(source);
      jscode.openingTags(masked);
      const ms = Number(process.hrtime.bigint() - start) / 1e6;
      assert.ok(ms < 2000, `${Math.round(ms)} ms`);
      assert.strictEqual(masked.length, source.length);
    });
  }
});

describe('maskMarkup', () => {
  const mask = (source) => jscode.maskMarkup(source);

  it('reads the short forms of an HTML comment', () => {
    assert.strictEqual(mask('<!--><h1>a</h1><!-- <h1> -->'), `${' '.repeat(5)}<h1>a</h1>${' '.repeat(13)}`);
    assert.strictEqual(mask('<!--[if !IE]><!--><h1>a</h1><!--<![endif]-->'), `${' '.repeat(18)}<h1>a</h1>${' '.repeat(16)}`);
  });

  it('an element that only starts like a script is read as markup', () => {
    const source = "<script-x>it's <h1>a</h1></script-x>";
    assert.strictEqual(mask(source), source);
  });

  it('scripts that never close: under 2 s', () => {
    const source = '<script>'.repeat(25000);
    const start = process.hrtime.bigint();
    assert.strictEqual(mask(source), source);
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    assert.ok(ms < 2000, `${Math.round(ms)} ms`);
  });
});

describe('test files are not checked', () => {
  it('a test that mocks next/image with a plain <img> passes; the same component does not', async () => {
    const source = "export const Image = (p) => <img src={p.src} />;\nexport const L = () => <a href=\"x\" target=\"_blank\">x</a>;\n";
    assert.deepStrictEqual(await findings({
      'src/a.test.tsx': source, 'src/__mocks__/image.jsx': source, 'src/__tests__/b.tsx': source, 'src/api.generated.tsx': source,
    }), {});
    assert.deepStrictEqual(await findings({ 'src/a.tsx': source }), {
      check_a11y: ['img-alt@1'], check_performance: ['raw-img@0'], check_seo: ['seo-security-target-blank@2'],
    });
  });
});

describe('check_seo: more than one <h1>', () => {
  const TWO = 'export default function P({ a }) { return a ? <h1>A</h1> : <h1>B</h1>; }\n';
  const seo = async (staged) => {
    const dir = createGitRepo(NEXT, staged);
    try {
      return await GUARDS.check_seo(dir);
    } finally {
      teardown(dir);
    }
  };

  for (const file of ['app/page.tsx', 'src/app/(shop)/items/[id]/page.tsx', 'apps/web/app/layout.jsx', 'src/pages/index.astro', 'pages/blog/index.tsx', 'pages/_document.tsx', 'src/App.tsx', 'App.jsx', 'index.html', 'public/index.html']) {
    it(`${file} is a page`, async () => {
      const res = await seo({ [file]: TWO });
      assert.deepStrictEqual(Object.values(res.data.violations).flat().map((v) => v.rule), ['seo-multiple-h1']);
    });
  }

  for (const file of ['src/components/index.tsx', 'src/homepage.tsx', 'app/homepage.tsx', 'app/hero/section.tsx', 'src/components/page.tsx', 'src/MyApp.tsx', 'src/webapp/page.tsx']) {
    it(`${file} is not a page`, async () => {
      assert.strictEqual((await seo({ [file]: TWO })).exitCode, 0);
    });
  }

  it('is a warning: it cannot tell branches apart; with another finding the result is an error', async () => {
    const warning = await seo({ 'app/page.tsx': TWO });
    assert.strictEqual(warning.exitCode, 1);
    assert.strictEqual(warning.level, 'warning');
    assert.strictEqual(warning.data.violations['app/page.tsx'][0].severity, 'warning');
    const error = await seo({ 'app/page.tsx': TWO, 'src/L.tsx': 'export const L = () => <a href="x" target="_blank">x</a>;\n' });
    assert.strictEqual(error.level, 'error');
    assert.strictEqual(error.data.violations['src/L.tsx'][0].severity, 'error');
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
const node = (dir, ...args) => spawnSync(process.execPath, args, { cwd: dir, encoding: 'utf-8' });
const MARKUP_GUARDS = Object.keys(GUARDS);

function project(files, config) {
  const dir = createTmpProject(files);
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.email', 'test@test.com');
  git(dir, 'config', 'user.name', 'Test');
  git(dir, 'config', 'commit.gpgsign', 'false');
  quietly(() => generateHarness(dir, config || autoDetectStack(dir)));
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '--no-verify', '-m', 'install');
  return dir;
}
/** Every installed markup guard loads and reports a real tag. */
function guardsRun(dir) {
  stageFiles(dir, { 'src/Bad.tsx': "export const B = () => <p>It's <img src=\"x\" /><a href=\"x\" target=\"_blank\">x</a></p>;\n" });
  const installed = MARKUP_GUARDS.filter((name) => fs.existsSync(path.join(dir, 'tools', `${name}.js`)));
  for (const name of installed) {
    const res = node(dir, `tools/${name}.js`);
    assert.strictEqual(res.stderr, '', name);
    const { data, skipped } = JSON.parse(res.stdout);
    if (!skipped) assert.ok(data.violations['src/Bad.tsx'], `${name}: ${res.stdout}`);
  }
  return installed;
}

describe('installed projects have the scanner next to the guards', () => {
  const STACKS = {
    'Next.js': [NEXT, undefined, MARKUP_GUARDS],
    Astro: [{ 'package.json': `${JSON.stringify({ dependencies: { astro: '^5.0.0' } })}\n` }, undefined, ['check_a11y', 'check_seo']],
    'the fallback frontend': [{ 'README.md': '# x\n' }, { projectType: 'frontend' }, ['check_seo']],
    'a Next.js part': [{ 'apps/web/package.json': NEXT['package.json'], 'apps/api/requirements.txt': 'fastapi\n' }, undefined, MARKUP_GUARDS],
  };
  for (const [name, [files, config, expected]] of Object.entries(STACKS)) {
    it(`install: ${name}`, () => {
      const dir = project(files, config);
      try {
        assert.ok(fs.existsSync(path.join(dir, 'tools', '_jscode.js')));
        assert.deepStrictEqual(guardsRun(dir), expected);
      } finally {
        teardown(dir);
      }
    });
  }

  it('update: a project that has the guards but not the scanner gets it', () => {
    const dir = project(NEXT);
    try {
      fs.rmSync(path.join(dir, 'tools', '_jscode.js'));
      quietly(() => updateHarness(dir));
      assert.deepStrictEqual(guardsRun(dir), MARKUP_GUARDS);
    } finally {
      teardown(dir);
    }
  });

  it('update --add-guards: the scanner comes with the guard', () => {
    const dir = project({ 'go.mod': 'module example.com/app\n' });
    try {
      fs.rmSync(path.join(dir, 'tools', '_jscode.js'), { force: true });
      quietly(() => updateHarness(dir, { addGuards: ['check_seo'] }));
      assert.deepStrictEqual(guardsRun(dir), ['check_seo']);
    } finally {
      teardown(dir);
    }
  });

  it('the hook reports several <h1> without blocking, and blocks with severities', () => {
    const dir = project({ ...NEXT, '.clckernel.yaml': 'severities:\n  verify_tdd: warning\n' });
    try {
      stageFiles(dir, { 'app/page.jsx': 'export default function P({ a }) { return a ? <h1>A</h1> : <h1>B</h1>; }\n' });
      const res = node(dir, 'tools/audit.js', '--hook');
      assert.strictEqual(res.status, 0, res.stdout + res.stderr);
      assert.match(res.stdout, /WARN check_seo[\s\S]*seo-multiple-h1, warning/);
      stageFiles(dir, { '.clckernel.yaml': 'severities:\n  verify_tdd: warning\n  check_seo: error\n' });
      assert.strictEqual(node(dir, 'tools/audit.js', '--hook').status, 1);
    } finally {
      teardown(dir);
    }
  });
});
