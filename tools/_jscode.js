/**
 * JavaScript/TypeScript source helpers shared by check_query_efficiency and
 * check_mcp_contracts (maskJs), by check_a11y, check_performance and check_seo
 * (maskTags, maskMarkup, openingTags) and by check_ui_reuse and
 * check_responsive (maskJsx, maskMarkup, maskCss). Not a parser: scanners that
 * blank comments and literal text so the guards' patterns only see code.
 *
 *   maskJs(source) -> { code, masked }
 *     code:   comments replaced by spaces (string literals kept)
 *     masked: comments AND the contents of string, template and regex
 *             literals replaced by spaces (the delimiters are kept)
 *   Both have the source's length and line breaks, so offsets and line
 *   numbers stay valid. Template literals are blanked whole, `${...}`
 *   included. A `/` starts a regex literal after an operator, an opening
 *   bracket, a comma or one of return/typeof/case/... (the usual heuristic).
 *   It knows no JSX: an apostrophe in JSX text opens a string.
 *
 *   maskTags(source) -> the source with the tags that are only text hidden
 *     Reads JSX. See its comment below.
 *
 *   maskJsx(source) -> { code, masked }
 *     maskJs for a source with JSX, read by the same scanner as maskTags.
 *
 * Self-contained: Node.js built-ins; the generated-file globs come from the
 * sibling _config.js (with yaml.js), installed next to every JS guard.
 */

const REGEX_PREFIX_CHARS = new Set('(,=:[!&|?{};+-*%<>~^'.split(''));
const REGEX_PREFIX_WORDS = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'yield', 'await']);

/**
 * @param {string} source
 * @returns {{ code: string, masked: string }}
 */
function maskJs(source) {
  const code = source.split('');
  const masked = source.split('');
  const blank = (arr, from, to) => {
    for (let k = from; k < to && k < arr.length; k++) if (arr[k] !== '\n' && arr[k] !== '\r') arr[k] = ' ';
  };
  const n = source.length;

  /** End (exclusive) of a quoted string starting at i. */
  const stringEnd = (i, quote) => {
    let j = i + 1;
    while (j < n && source[j] !== quote && source[j] !== '\n') j += source[j] === '\\' ? 2 : 1;
    return Math.min(j + 1, n);
  };

  /** End (exclusive) of a template literal starting at i, `${}` nesting included. */
  const templateEnd = (i) => {
    let j = i + 1;
    while (j < n) {
      if (source[j] === '\\') { j += 2; continue; }
      if (source[j] === '`') return j + 1;
      if (source[j] === '$' && source[j + 1] === '{') { j = codeEnd(j + 2); continue; }
      j++;
    }
    return n;
  };

  /** End (exclusive) of the code inside `${ ... }` starting at i (after the brace). */
  const codeEnd = (i) => {
    let depth = 1;
    let j = i;
    while (j < n && depth > 0) {
      const ch = source[j];
      if (ch === '`') { j = templateEnd(j); continue; }
      if (ch === '"' || ch === "'") { j = stringEnd(j, ch); continue; }
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
      j++;
    }
    return j;
  };

  const regexAllowed = (i) => {
    let k = i - 1;
    while (k >= 0 && /\s/.test(source[k])) k--;
    if (k < 0) return true;
    if (REGEX_PREFIX_CHARS.has(source[k])) return true;
    const word = /[A-Za-z_$][\w$]*$/.exec(source.slice(Math.max(0, k - 12), k + 1));
    return Boolean(word && REGEX_PREFIX_WORDS.has(word[0]));
  };

  let i = 0;
  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '/' && next === '/') {
      let j = source.indexOf('\n', i);
      if (j < 0) j = n;
      blank(code, i, j);
      blank(masked, i, j);
      i = j;
    } else if (ch === '/' && next === '*') {
      let j = source.indexOf('*/', i + 2);
      j = j < 0 ? n : j + 2;
      blank(code, i, j);
      blank(masked, i, j);
      i = j;
    } else if (ch === '"' || ch === "'") {
      const j = stringEnd(i, ch);
      blank(masked, i + 1, j - 1);
      i = j;
    } else if (ch === '`') {
      const j = templateEnd(i);
      blank(masked, i + 1, j - 1);
      i = j;
    } else if (ch === '/' && regexAllowed(i)) {
      let j = i + 1;
      let inClass = false;
      while (j < n && source[j] !== '\n') {
        if (source[j] === '\\') { j += 2; continue; }
        if (source[j] === '[') inClass = true;
        else if (source[j] === ']') inClass = false;
        else if (source[j] === '/' && !inClass) break;
        j++;
      }
      blank(masked, i + 1, j);
      j++;
      while (j < n && /[a-z]/i.test(source[j])) j++;
      i = j;
    } else {
      i++;
    }
  }
  return { code: code.join(''), masked: masked.join('') };
}

/**
 * Index of the bracket closing the one at `open` in masked text, or -1.
 * @param {string} masked
 * @param {number} open - Index of '(', '{' or '['
 * @returns {number}
 */
function matchingClose(masked, open) {
  const pairs = { '(': ')', '{': '}', '[': ']' };
  const stack = [];
  for (let i = open; i < masked.length; i++) {
    const ch = masked[i];
    if (pairs[ch]) stack.push(pairs[ch]);
    else if (ch === ')' || ch === '}' || ch === ']') {
      if (stack.pop() !== ch) return -1;
      if (stack.length === 0) return i;
    }
  }
  return -1;
}

/** 1-based line of an offset. */
function lineOf(text, offset) {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i++) if (text[i] === '\n') line++;
  return line;
}

// ── Tags ─────────────────────────────────────────────────────────────────────

const FAIL = -1;
/** An expression can start after these words: a regex or a JSX element, not a division or a comparison. */
const PREFIX_WORDS = new Set([...REGEX_PREFIX_WORDS, 'default', 'instanceof']);
const CONDITION_WORDS = new Set(['if', 'while', 'for', 'with']);
/** Lowercase words that open a TypeScript cast (`<any>x`, `<const T>(x) => x`), never a host tag. */
const TYPE_WORDS = new Set([
  'any', 'unknown', 'never', 'void', 'null', 'undefined', 'string', 'number', 'boolean', 'bigint',
  'const', 'typeof', 'keyof', 'readonly', 'unique', 'true', 'false',
]);
const TAG_START = /[\p{ID_Start}_$>]/u;
const SPACES = /\s*/y;
const WORD = /[\p{ID_Continue}$]+/uy;
const REGEX_END = /\/\w*/y;
const JSX_NAME = /[\p{ID_Start}_$][\p{ID_Continue}$.:-]*/uy;
const JSX_CLOSER = /<\/\s*([\p{ID_Continue}$.:-]*)\s*>/u;
/** `<T,` and `<T = X`: type parameters, never a tag. `<T extends X` could also be a tag with two attributes. */
const TYPE_PARAMETERS = /<[\p{ID_Continue}$]+\s*[,=]/uy;
const TYPE_CONSTRAINT = /<[\p{ID_Continue}$]+\s+extends\s+[^\s=/>]/uy;
const CHILD_STOP = /[<{]/g;
const TEMPLATE_STOP = /[\\`]|\$\{/g;
/** Tokens read per character before the scanner gives up (unbalanced input is read more than once). */
const MAX_PASSES = 10;

/** The match of a sticky or global regex at (or from) an offset. */
function execAt(re, text, offset) {
  re.lastIndex = offset;
  return re.exec(text);
}

/**
 * The source with the tags that are only text hidden, for guards that look
 * for tags: comments become spaces, and inside string, template and regex
 * literals (JSX attribute strings included) only the `<` does, so attribute
 * values such as `id={"x"}` can still be read. JSX tags and JSX text are left
 * as they are. Same length and line breaks as the source.
 *
 * Three modes that call each other: code (JS/TS), tag (`<name attrs>`) and
 * children (JSX text, where an apostrophe, `//` or `/` is only text). A `<`
 * opens JSX where an expression can start; an element that never closes is
 * undone and its `<` is an operator (a cast, a generic arrow). When the
 * scanner cannot read the source (an element it takes for JSX does not
 * close, an unterminated string, unbalanced brackets), the source is
 * returned as it is: a guard then reports a tag that may be text, and never
 * misses one that is rendered.
 * @param {string} source
 * @returns {string}
 */
function maskTags(source) {
  return blankEdits(source, readEdits(source), (edit, ch) => edit.comment || ch === '<');
}

/**
 * maskJs for a source with JSX: `code` has the comments blanked, `masked` the
 * contents of string, template and regex literals too (JSX attribute strings
 * included; the code inside `${...}` stays). Same length and line breaks as
 * the source, so a match at `i` starts in a comment when `code[i]` is not
 * `source[i]`, and in a comment or a literal when `masked[i]` is not. When the
 * scanner cannot read the source, both are the source.
 * @param {string} source
 * @returns {{ code: string, masked: string }}
 */
function maskJsx(source) {
  const edits = readEdits(source);
  return {
    code: blankEdits(source, edits, (edit) => edit.comment),
    masked: blankEdits(source, edits, () => true),
  };
}

/** The tagEdits of a source, or null when it cannot be read. */
function readEdits(source) {
  try {
    return tagEdits(source);
  } catch (err) {
    // Nested too deep for the call stack: unreadable.
    if (!(err instanceof RangeError)) throw err;
    return null;
  }
}

/** The source with the characters of its edits that `hides(edit, ch)` picks blanked; line breaks are kept. */
function blankEdits(source, edits, hides) {
  if (edits === null) return source;
  const out = source.split('');
  const pending = [edits];
  while (pending.length > 0) {
    for (const edit of pending.pop()) {
      if (Array.isArray(edit)) {
        pending.push(edit);
        continue;
      }
      for (let k = edit.from; k < edit.to; k++) {
        if (out[k] !== '\n' && out[k] !== '\r' && hides(edit, out[k])) out[k] = ' ';
      }
    }
  }
  return out.join('');
}

/**
 * The comments and literals of a source: `{ from, to, comment }` ranges,
 * nested in arrays (one per JSX element), or null when the source cannot be
 * read. Every reader returns the offset after what it read, or FAIL.
 */
function tagEdits(source) {
  const n = source.length;
  const elements = new Map(); // offset of `<` -> the element read there
  const closers = new Map(); // offset of `</` -> the closing tag read there
  const lastCloser = new Map(); // tag name -> offset of its last closing tag
  for (const closer of source.matchAll(new RegExp(JSX_CLOSER, 'gu'))) {
    closers.set(closer.index, closer);
    lastCloser.set(closer[1], closer.index);
  }
  let steps = MAX_PASSES * (n + 1000);

  /** Counts one token; false once the source has been read too many times. */
  const step = () => --steps > 0;
  const skipSpaces = (i) => i + execAt(SPACES, source, i)[0].length;

  /** Whether a closing tag of that name comes after i: without one, an element cannot close. */
  const closesAfter = (name, i) => lastCloser.has(name) && lastCloser.get(name) >= i;

  /** A comment at i: its end; i when there is none. */
  const comment = (i, edits) => {
    if (source[i] !== '/' || (source[i + 1] !== '/' && source[i + 1] !== '*')) return i;
    const line = source[i + 1] === '/';
    const close = source.indexOf(line ? '\n' : '*/', i + 2);
    if (close < 0 && !line) return FAIL;
    const to = close < 0 ? n : close + (line ? 0 : 2);
    edits.push({ from: i, to, comment: true });
    return to;
  };

  /** A quoted JS string: escapes, and no line break unless escaped. */
  const string = (i, edits) => {
    let j = i + 1;
    while (j < n && source[j] !== source[i]) {
      if (source[j] === '\n') return FAIL;
      if (source[j] !== '\\') j += 1;
      else j += source[j + 1] === '\r' && source[j + 2] === '\n' ? 3 : 2;
    }
    if (j >= n) return FAIL;
    edits.push({ from: i + 1, to: j });
    return j + 1;
  };

  const template = (i, edits) => {
    let from = i + 1;
    let j = from;
    while (step()) {
      const stop = execAt(TEMPLATE_STOP, source, j);
      if (!stop) return FAIL;
      j = stop.index + 2;
      if (stop[0] === '\\') continue;
      edits.push({ from, to: stop.index });
      if (stop[0] === '`') return stop.index + 1;
      j = code(j, edits, false);
      if (j === FAIL) return FAIL;
      from = j;
    }
    return FAIL;
  };

  /** A regex literal with its flags; FAIL when no `/` closes it on its line (a division). */
  const regex = (i, edits) => {
    let inClass = false;
    let j = i + 1;
    for (; j < n && source[j] !== '\n'; j++) {
      if (source[j] === '\\') j++;
      else if (source[j] === '[') inClass = true;
      else if (source[j] === ']') inClass = false;
      else if (source[j] === '/' && !inClass) break;
    }
    if (source[j] !== '/') {
      steps -= j - i; // read again as a division
      return FAIL;
    }
    edits.push({ from: i + 1, to: j });
    return j + execAt(REGEX_END, source, j)[0].length;
  };

  /**
   * Code from i to the `}` that closes it, or to the end of the file (`top`).
   * `operand`: the previous token ends an expression, so `/` divides and `<`
   * compares; otherwise they open a regex and a JSX element.
   */
  const code = (start, edits, top) => {
    const open = [];
    let i = start;
    let operand = false;
    let word = '';
    let member = false;
    if (top && source.startsWith('#!')) {
      i = source.indexOf('\n') < 0 ? n : source.indexOf('\n');
      edits.push({ from: 0, to: i, comment: true });
    }
    for (i = skipSpaces(i); i < n; i = skipSpaces(i)) {
      if (!step()) return FAIL;
      const ch = source[i];
      const next = source[i + 1];
      const before = word;
      const wasMember = member;
      word = '';
      member = false;

      const afterComment = comment(i, edits);
      if (afterComment !== i) {
        if (afterComment === FAIL) return FAIL;
        i = afterComment;
        word = before;
        member = wasMember;
        continue;
      }
      let end = i;
      if (ch === '"' || ch === "'") end = string(i, edits);
      else if (ch === '`') end = template(i, edits);
      else if (ch === '/' && !operand) end = regex(i, edits);
      if (end > i) {
        i = end;
        operand = true;
        continue;
      }
      if (end === FAIL && ch !== '/') return FAIL;

      const name = execAt(WORD, source, i);
      if (name) {
        i += name[0].length;
        word = wasMember ? '' : name[0];
        // `for (a of b)`: elsewhere `of` is a name.
        operand = !PREFIX_WORDS.has(word) || (word === 'of' && !operand);
        continue;
      }
      if (ch === '<') {
        if (!operand && TAG_START.test(next || '')) {
          const found = element(i);
          if (found.end !== FAIL) {
            edits.push(found.edits);
            i = found.end;
            operand = true;
            continue;
          }
          if (found.jsx) return FAIL;
        }
        // A closing tag where code is expected: something above was misread.
        if (next === '/' && TAG_START.test(source[i + 2] || '')) return FAIL;
        operand = false;
        i += next === '<' ? 2 : 1; // `<<` is one operator
        continue;
      }
      if (ch === '(' || ch === '[' || ch === '{') {
        open.push({ ch, condition: CONDITION_WORDS.has(before) });
      } else if (ch === ')' || ch === ']' || ch === '}') {
        if (open.length === 0) return ch === '}' && !top ? i + 1 : FAIL;
        const from = open.pop();
        if (`${from.ch}${ch}` !== '()' && `${from.ch}${ch}` !== '[]' && `${from.ch}${ch}` !== '{}') return FAIL;
        // After `if (...)` and after a block a statement starts.
        operand = ch === ']' || (ch === ')' && !from.condition);
        i++;
        continue;
      } else if ((ch === '+' || ch === '-') && next === ch) {
        // `i++ / 2`: a division.
        operand = true;
        i += 2;
        continue;
      } else if (ch === '!' && operand && next !== '=' && !/\s/.test(source[i - 1])) {
        // TypeScript's `x!`: still an operand.
        i++;
        continue;
      }
      member = ch === '.' && !source.startsWith('...', i);
      operand = member || ch === '#' || ch === '@';
      i += ch === '.' && !member ? 3 : 1;
    }
    return top && open.length === 0 ? n : FAIL;
  };

  /** The `<...>` type arguments of a component. */
  const typeArguments = (i, edits) => {
    let depth = 0;
    let j = i;
    while (j < n && step()) {
      const ch = source[j];
      const afterComment = comment(j, edits);
      if (afterComment !== j) j = afterComment;
      else if (ch === '"' || ch === "'") j = string(j, edits);
      else if (ch === '`') j = template(j, edits);
      else {
        if (ch === '<') depth++;
        else if (ch === '>' && source[j - 1] !== '=') depth--;
        j++;
        if (depth === 0) return j;
      }
      if (j === FAIL) return FAIL;
    }
    return FAIL;
  };

  /**
   * The JSX element whose `<` is at i, read once: { end, edits, jsx }. When
   * end is FAIL, `jsx` says whether it was an element the scanner could not
   * read; otherwise it was a cast or type parameters.
   */
  const element = (i) => {
    if (elements.has(i)) return elements.get(i);
    const name = (execAt(JSX_NAME, source, i + 1) || [''])[0];
    const tag = { name, attributes: false, edits: [] };
    const found = { end: elementEnd(i + 1 + name.length, tag), edits: tag.edits, jsx: true };
    if (found.end === FAIL && execAt(TYPE_PARAMETERS, source, i)) {
      found.jsx = false;
    } else if (found.end === FAIL && !closesAfter(name, i)) {
      const host = name === '' || /^[a-z][^.]*$/.test(name);
      found.jsx = (host || tag.attributes) && !TYPE_WORDS.has(name) && !execAt(TYPE_CONSTRAINT, source, i);
    }
    elements.set(i, found);
    return found;
  };

  /** The end of an element from the end of its name: attributes, children and closing tag. */
  const elementEnd = (start, tag) => {
    const { name, edits } = tag;
    let i = source[start] === '<' ? typeArguments(start, edits) : start;
    if (i === FAIL) return FAIL;

    for (i = skipSpaces(i); source[i] !== '>'; i = skipSpaces(i)) {
      if (i >= n || !step()) return FAIL;
      const ch = source[i];
      const afterComment = comment(i, edits);
      if (afterComment !== i) {
        if (afterComment === FAIL) return FAIL;
        i = afterComment;
        continue;
      }
      if (ch === '/') {
        const close = skipSpaces(i + 1);
        return source[close] === '>' ? close + 1 : FAIL;
      }
      if (ch === '{') {
        i = code(i + 1, edits, false);
        if (i === FAIL) return FAIL;
      } else if (ch === '"' || ch === "'") {
        // An attribute string has no escapes and may span lines.
        const close = source.indexOf(ch, i + 1);
        if (close < 0) return FAIL;
        edits.push({ from: i + 1, to: close });
        i = close + 1;
      } else if (ch === '=') {
        i = skipSpaces(i + 1);
        if (source[i] === '<') {
          const value = element(i);
          if (value.end === FAIL) return FAIL;
          edits.push(value.edits);
          i = value.end;
        }
      } else {
        const attribute = execAt(JSX_NAME, source, i);
        if (!attribute) return FAIL;
        i += attribute[0].length;
      }
      tag.attributes = true;
    }
    i++;

    if (!closesAfter(name, i)) return FAIL;
    while (step()) {
      const stop = execAt(CHILD_STOP, source, i);
      if (!stop) return FAIL;
      i = stop.index;
      if (stop[0] === '{') {
        i = code(i + 1, edits, false);
        if (i === FAIL) return FAIL;
        continue;
      }
      const closer = closers.get(i);
      if (closer) return closer[1] === name ? i + closer[0].length : FAIL;
      if (!TAG_START.test(source[i + 1] || '')) return FAIL;
      const child = element(i);
      if (child.end === FAIL) return FAIL;
      edits.push(child.edits);
      i = child.end;
    }
    return FAIL;
  };

  const edits = [];
  return code(0, edits, true) === FAIL ? null : edits;
}

/** A text as spaces; line breaks are kept. */
const spaces = (text) => text.replace(/[^\r\n]/g, ' ');

/**
 * A quoted string, an unquoted `url(...)`, a `//` line (a comment in SCSS and
 * Less) or a block comment; group 1 is the end of a comment that closes.
 */
const CSS_TOKEN = /"[^"\\\n]*(?:\\(?:\r\n|[\s\S])[^"\\\n]*)*"?|'[^'\\\n]*(?:\\(?:\r\n|[\s\S])[^'\\\n]*)*'?|url\((?!\s*["'])[^)\\]*(?:\\[\s\S][^)\\]*)*|\/\/.*|\/\*[\s\S]*?(?:(\*\/)|$)/gi;

/**
 * CSS with its block comments blanked (same length and line breaks). A
 * comment that never closes stays, and so do strings and `//` lines.
 * @param {string} source
 * @returns {string}
 */
function maskCss(source) {
  return source.replace(CSS_TOKEN, (token, closed) => (closed ? spaces(token) : token));
}

/**
 * maskTags for markup files (.html, .vue, .astro): HTML comments become
 * spaces, `<script>` bodies (and the Astro frontmatter) go through
 * `maskScript`, and `<style>` bodies through `maskStyle` (by default they have
 * no tags). With `astro`, a commented-out expression (an opening brace
 * followed by a block comment) is blanked too. The rest is markup and stays as
 * it is, strings inside template expressions included.
 * @param {string} source
 * @param {{ astro?: boolean, maskScript?: (text: string) => string, maskStyle?: (text: string) => string }} [options]
 *   Both functions keep the length and the line breaks of the text.
 * @returns {string}
 */
function maskMarkup(source, { astro = false, maskScript = maskTags, maskStyle = (text) => text.replace(/</g, ' ') } = {}) {
  let out = '';
  let from = 0;
  if (astro) {
    const fence = /^(\uFEFF?\s*---)([^\S\n]*\n(?:[\s\S]*?\n)?)---/.exec(source);
    if (fence) {
      out = `${fence[1]}${maskScript(fence[2])}`;
      from = out.length;
    }
  }
  const stops = astro ? /<!--|<(script|style)(?=[\s/>])|\{\s*(?=\/\*)/gi : /<!--|<(script|style)(?=[\s/>])/gi;
  stops.lastIndex = from;
  const unclosed = new Set();
  for (let stop = stops.exec(source); stop; stop = stops.exec(source)) {
    let start = stops.lastIndex;
    let end;
    if (stop[1]) {
      start = tagEnd(source, start);
      if (start < 0) break;
      stops.lastIndex = start;
      const name = stop[1].toLowerCase();
      if (source[start - 2] === '/' || unclosed.has(name)) continue;
      const closer = execAt(new RegExp(`</${name}\\s*>`, 'gi'), source, start);
      if (!closer) {
        unclosed.add(name);
        continue;
      }
      end = closer.index;
    } else {
      const closer = stop[0] === '<!--' ? '-->' : '*/';
      // `<!-->` is a whole comment; `/*/` is not.
      end = source.indexOf(closer, closer === '-->' ? start - 2 : start + 2);
      if (end < 0) break;
      if (closer === '-->') start = stop.index;
      end += closer.length;
    }
    const text = source.slice(start, end);
    out += source.slice(from, start);
    if (!stop[1]) out += spaces(text);
    else out += stop[1].toLowerCase() === 'script' ? maskScript(text) : maskStyle(text);
    from = end;
    stops.lastIndex = end;
  }
  return out + source.slice(from);
}

/**
 * Offset after the `>` that ends the tag whose name ends at `from`, or -1. A
 * '>' inside {...} expressions or quotes (e.g. an arrow function in onChange)
 * does not end it.
 */
function tagEnd(text, from) {
  let depth = 0;
  let quote = null;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote && text[i - 1] !== '\\') quote = null;
    } else if (c === '"' || c === "'" || c === '`') {
      quote = c;
    } else if (c === '{') {
      depth += 1;
    } else if (c === '}') {
      depth -= 1;
    } else if (c === '>' && depth <= 0) {
      return i + 1;
    }
  }
  return -1;
}

/**
 * Opening tags of a JSX/HTML source, read whole: attributes may span several
 * lines (see tagEnd). Each tag reports the line it starts on; one without an
 * end is left out.
 * @param {string} content
 * @returns {Array<{name: string, attrs: string, start: number, end: number, line: number}>}
 */
function openingTags(content) {
  const tags = [];
  const lastEnd = content.lastIndexOf('>');
  // Text with many unclosed tags would be read whole for each one: past this
  // many characters a tag ends at its first '>'.
  let budget = 100 * (content.length + 1000);
  let line = 1;
  let counted = 0;
  for (const match of content.matchAll(/<([A-Za-z][\w.:-]*)/g)) {
    const from = match.index + match[0].length;
    if (from > lastEnd) break;
    const end = budget > 0 ? tagEnd(content, from) : content.indexOf('>', from) + 1;
    budget -= (end < 0 ? content.length : end) - from;
    for (; counted < match.index; counted++) if (content[counted] === '\n') line++;
    if (end < 0) continue;
    tags.push({ name: match[1], attrs: content.slice(from, end - 1), start: match.index, end, line });
  }
  return tags;
}

/** Test files and type declarations the JS guards skip. */
const TEST_FILE_RES = [
  /(^|\/)(__tests__|__mocks__)\//,
  /\.(test|spec)\.[cm]?[jt]sx?$/,
  /\.d\.[cm]?ts$/,
];

/**
 * Generated code: the GENERATED_FILES globs of the sibling _config.js, the one
 * list verify_tdd uses too. An older _config.js without the export yields none.
 */
let generated = null;
function isGenerated(file) {
  if (generated === null) {
    try {
      const { globToRegex } = require('./yaml.js');
      generated = (require('./_config.js').GENERATED_FILES || []).map(globToRegex);
    } catch {
      generated = [];
    }
  }
  return generated.some((re) => re.test(file));
}

/** True for a test file, a type declaration or a generated file. */
function isTestOrGenerated(file) {
  return TEST_FILE_RES.some((re) => re.test(file)) || isGenerated(file);
}

/** Extensions of the JS/TS sources the guards read. */
const JS_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts'];

module.exports = {
  maskJs, matchingClose, lineOf, isTestOrGenerated, JS_EXTENSIONS, maskTags, maskJsx, maskMarkup, maskCss, openingTags,
};
