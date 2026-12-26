#!/usr/bin/env node
/**
 * Renders the role agents (sdds/role-agents-multi): one file per tool and
 * role, from the shared bodies in templates/role-agents/<role>.md and the
 * headers of src/role-agents.js, into templates/role-agents/<tool>/. The
 * rendered files are committed: install copies them and
 * src/known-hashes.json records them. Run it after editing a body or a
 * header, then `node scripts/build-known-hashes.js` (tests fail until you do).
 */
const fs = require('fs');
const path = require('path');
const { ROLES, ROLE_AGENT_TOOLS, TEMPLATES_DIR, fileName, renderRoleAgent } = require('../src/role-agents');

/** { '<tool>/<file>': content } for every tool and role, without a model. */
function render() {
  const out = {};
  for (const tool of ROLE_AGENT_TOOLS) {
    for (const role of ROLES) out[`${tool}/${fileName(tool, role)}`] = renderRoleAgent(tool, role);
  }
  return out;
}

if (require.main === module) {
  const files = render();
  for (const tool of ROLE_AGENT_TOOLS) {
    const dir = path.join(TEMPLATES_DIR, tool);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
  }
  for (const [rel, content] of Object.entries(files)) fs.writeFileSync(path.join(TEMPLATES_DIR, rel), content, 'utf-8');
  console.log(`role agents: ${Object.keys(files).length} files -> ${path.relative(path.join(__dirname, '..'), TEMPLATES_DIR)}/<tool>/`);
}

module.exports = { render };
