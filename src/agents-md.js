/**
 * The project's AGENTS.md and the kernel rules. Install and update write the
 * rules when the file does not exist, or when it only holds blocks a tool
 * generated; text the project wrote is never changed. The plan records
 * whether the file ends up with the rules (plan.agentsRules).
 */

const path = require('path');

const AGENTS_FILE = 'AGENTS.md';

/**
 * Marks of the kernel rules, any one of them: projects rename headings and
 * rewrite sections. The signature also has the name of the first versions.
 */
const KERNEL_RULES = /RULE #0\b|Universal Command Interface|(?:Forged|Governed) by \*\*CLC (?:Kernel|Forge)\b/i;

/** A block Next.js writes and later replaces or removes by its markers. */
const GENERATED_BLOCK = /<!-- BEGIN:(nextjs-[\w-]+) -->[\s\S]*?<!-- END:\1 -->/g;

/** Whether an AGENTS.md text has the kernel rules. */
function hasKernelRules(text) {
  return KERNEL_RULES.test(text);
}

/** Whether nobody wrote the text: only generated blocks and whitespace. */
function isGenerated(text) {
  return text.replace(GENERATED_BLOCK, '').trim() === '';
}

/** The rules, a blank line and the original bytes. */
function withRules(rules, original) {
  if (!original || original.length === 0) return rules;
  return Buffer.concat([Buffer.from(`${rules.trimEnd()}\n\n`, 'utf-8'), original]);
}

/**
 * Gives a project the kernel rules in AGENTS.md:
 *   - no file, or only generated blocks: the rules are written, before the blocks;
 *   - a file that has the rules, also rewritten ones: left as it is;
 *   - anything else is the project's: left as it is, and the rules followed by
 *     its text go to AGENTS.md.clckernel-new, a protected entry of the plan.
 * update.exclude keeps the file out of all of it.
 * @param {object} io - Active io session
 * @param {string} targetDir - Project root
 * @param {string} rules - The AGENTS.md of the detected stack
 */
function provideAgentsMd(io, targetDir, rules) {
  const file = path.join(targetDir, AGENTS_FILE);
  const original = io.exists(file) ? io.read(file) : Buffer.alloc(0); // null: not a regular file
  const text = original ? original.toString('utf-8') : null;
  if (text !== null && hasKernelRules(text)) {
    io.noteAgentsRules('present');
  } else if (text !== null && isGenerated(text)) {
    const status = io.writeFile(file, withRules(rules, original));
    io.noteAgentsRules(status === 'excluded' ? 'missing' : 'present');
  } else {
    io.protect(AGENTS_FILE, withRules(rules, original),
      'it has no kernel rules; the copy holds them, followed by your text');
    io.noteAgentsRules('missing');
  }
}

module.exports = { AGENTS_FILE, provideAgentsMd, hasKernelRules };
