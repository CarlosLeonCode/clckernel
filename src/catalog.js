/**
 * CLC Kernel — Central Safeguard Catalog
 *
 * Single source of truth describing every safeguard/guard the clckernel
 * framework knows about: descriptions and audit lenses (tools/audit.js).
 * It does not choose what install puts in a project (the
 * adapters' manifests do) and its severity/gate_mode fields are not
 * configurable here: the audit honours the guard's own `level` and the
 * `severities` key of .clckernel.yaml instead.
 *
 * Entry shape (design §1.2, additive fields noted):
 *   name        {string}        guard script basename WITHOUT extension
 *   labels      {string[]}      alias labels (yaml/js/python variants) for config matching
 *   checks      {string}        short description of what the safeguard verifies (design §1.2)
 *   verify      {string[]}      plausible verify_* audit-goal tokens this safeguard covers
 *   applies_when{string}        applicability predicate key (stack/project conditions)
 *   severity    {string}        'error' | 'warning' | 'advisory' (catalog default)
 *   gate_mode   {string}        'hard' | 'advisory' (catalog default)
 *   config_keys {string[]}      .clckernel.yaml keys this safeguard reads (tools/_config.js)
 *   phase       {string}        10-phase harness phase: 'audit' | 'test' | 'review' | 'handover'
 *   file        {string|null}   bundled tools/ file(s), '+' separated; null = external CLI
 *   manifest    {boolean}       true = declared by >=1 adapter manifest (design §1.2)
 *   planned     {boolean}       true = tool file not yet materialized (future slice)
 *   since       {string}        optional: kernel version that brought the guard ('X.Y.Z');
 *                               entries without it are the v2.0.0 baseline. update lists the
 *                               bundled guards whose since is newer than the project's
 *                               registry kernelVersion (updater.whatsNew)
 *   adopt       {string}        optional: one line on what to check before adopting the
 *                               guard and whether it blocks commits (update, agents)
 */

const SAFEGUARD_CATALOG = [
  { name: 'scan_secrets', labels: ['scan_secrets', 'scan_secrets.js', 'scan_secrets.py'],
    checks: 'Secret & private-key leak scan', verify: ['verify_secret_leaks', 'verify_no_hardcoded_secrets'],
    applies_when: 'always', severity: 'error', gate_mode: 'hard', config_keys: ['exclude_paths'],
    phase: 'audit', file: 'scan_secrets.js+scan_secrets.py', manifest: true, planned: false, lens: 'security' },

  { name: 'check_architecture', labels: ['check_architecture', 'check_architecture.js', 'check_architecture.py'],
    checks: 'Clean Architecture layer / server-component boundaries', verify: ['verify_architecture_layers', 'verify_server_component_boundaries'],
    applies_when: 'frontend,backend', severity: 'error', gate_mode: 'hard', config_keys: ['exclude_paths'],
    phase: 'audit', file: 'check_architecture.js+check_architecture.py', manifest: true, planned: false, lens: 'architecture' },

  { name: 'check_custom', labels: ['check_custom', 'check_custom.js', 'check_custom.py'],
    checks: 'User-defined regex rules from `.clckernel.yaml`', verify: ['verify_custom_rules', 'verify_user_defined_regex_rules'],
    applies_when: 'always', severity: 'error', gate_mode: 'hard', config_keys: ['rules', 'exclude_paths'],
    phase: 'audit', file: 'check_custom.js+check_custom.py', manifest: true, planned: false, lens: 'architecture' },

  { name: 'check_a11y', labels: ['check_a11y', 'check_a11y.js'],
    checks: 'ARIA + alt accessibility', verify: ['verify_a11y', 'verify_accessibility'],
    applies_when: 'frontend', severity: 'error', gate_mode: 'hard', config_keys: ['exclude_paths'],
    phase: 'audit', file: 'check_a11y.js', manifest: true, planned: false, lens: 'correctness' },

  { name: 'check_ui_reuse', labels: ['check_ui_reuse', 'check_ui_reuse.js'],
    checks: 'UI primitive reuse from components/ui/', verify: ['verify_ui_reuse', 'verify_component_reuse'],
    applies_when: 'frontend', severity: 'warning', gate_mode: 'advisory', config_keys: ['exclude_paths'],
    phase: 'audit', file: 'check_ui_reuse.js', manifest: true, planned: false, lens: 'architecture' },

  { name: 'check_performance', labels: ['check_performance', 'check_performance.js'],
    checks: 'next/image + tree-shaking', verify: ['verify_performance', 'verify_image_optimization'],
    applies_when: 'frontend', severity: 'warning', gate_mode: 'advisory', config_keys: ['exclude_paths'],
    phase: 'audit', file: 'check_performance.js', manifest: true, planned: false, lens: 'performance' },

  { name: 'check_responsive', labels: ['check_responsive', 'check_responsive.js'],
    checks: 'Mobile-first responsiveness, fixed-width overflow & touch target size', verify: ['verify_responsive', 'verify_mobile_adaptability'],
    applies_when: 'frontend', severity: 'warning', gate_mode: 'advisory', config_keys: ['exclude_paths'],
    phase: 'audit', file: 'check_responsive.js', manifest: true, planned: false, lens: 'performance' },

  { name: 'check_seo', labels: ['check_seo', 'check_seo.js'],
    checks: 'SEO & GEO heuristics: single <h1>, GEO meta formats, LCP image priority, target="_blank" rel', verify: ['verify_seo', 'verify_geo_metadata', 'verify_core_web_vitals'],
    applies_when: 'frontend', severity: 'warning', gate_mode: 'advisory', config_keys: ['exclude_paths'],
    phase: 'audit', file: 'check_seo.js', manifest: true, planned: false, lens: 'performance' },

  { name: 'check_storybook', labels: ['check_storybook', 'check_storybook.js'],
    checks: 'Storybook coverage (`.stories.tsx`)', verify: ['verify_storybook_coverage'],
    applies_when: 'frontend', severity: 'warning', gate_mode: 'advisory', config_keys: ['exclude_paths'],
    phase: 'audit', file: 'check_storybook.js', manifest: false, planned: false, lens: 'performance' },

  { name: 'check_api_contracts', labels: ['check_api_contracts', 'check_api_contracts.js'],
    checks: 'Zod response-schema parsing', verify: ['verify_api_contracts', 'verify_response_schemas'],
    applies_when: 'frontend', severity: 'error', gate_mode: 'hard', config_keys: ['exclude_paths'],
    phase: 'audit', file: 'check_api_contracts.js', manifest: false, planned: false, lens: 'correctness' },

  { name: 'check_migrations', labels: ['check_migrations', 'check_migrations.py'],
    checks: 'Alembic/Django migration reversibility (upgrade/downgrade, destructive operations)', verify: ['verify_migration_idempotency'],
    applies_when: 'backend,fastapi,django', severity: 'error', gate_mode: 'hard', config_keys: ['exclude_paths'],
    phase: 'audit', file: 'check_migrations.py', manifest: true, planned: false, lens: 'architecture' },

  { name: 'verify_tdd', labels: ['verify_tdd', 'verify_tdd.js', 'verify_tdd.py'],
    checks: 'red→green (pytest / vitest / jest / node:test / go test / cargo test / RSpec / Minitest / PHPUnit / Pest): changed tests fail on BASE and pass on the staged code', verify: ['verify_tdd_red_green', 'verify_tdd_evidence'],
    applies_when: 'frontend,backend,agent-os', severity: 'error', gate_mode: 'hard', config_keys: ['tdd', 'exclude_paths'],
    phase: 'audit', file: 'verify_tdd.js+verify_tdd.py', manifest: true, planned: false, lens: 'correctness' },

  { name: 'check_scope', labels: ['check_scope', 'check_scope.py'],
    checks: 'git-diff vs SDD-authorization scope guardrail', verify: ['verify_scope_authorization', 'verify_sdd_scope'],
    applies_when: 'always', severity: 'error', gate_mode: 'hard', config_keys: ['exclude_paths'],
    phase: 'audit', file: 'check_scope.py', manifest: false, planned: false, lens: 'correctness' },

  { name: 'celery_guard', labels: ['celery_guard', 'celery_guard.py'],
    checks: 'Broker URL exposure, ignore_result, result backend', verify: ['verify_celery_broker_config'],
    applies_when: 'celery', severity: 'error', gate_mode: 'hard', config_keys: ['exclude_paths'],
    phase: 'audit', file: 'celery_guard.py', manifest: true, planned: false, lens: 'security' },

  { name: 'redis_guard', labels: ['redis_guard', 'redis_guard.py'],
    checks: 'decode_responses, connect timeout, hardcoded URLs', verify: ['verify_redis_config'],
    applies_when: 'redis', severity: 'error', gate_mode: 'hard', config_keys: ['exclude_paths'],
    phase: 'audit', file: 'redis_guard.py', manifest: true, planned: false, lens: 'security' },

  { name: 'postgres_guard', labels: ['postgres_guard', 'postgres_guard.py'],
    checks: 'Raw SQL string formatting, hstore misuse', verify: ['verify_postgres_sql_usage'],
    applies_when: 'postgresql', severity: 'error', gate_mode: 'hard', config_keys: ['exclude_paths'],
    phase: 'audit', file: 'postgres_guard.py', manifest: true, planned: false, lens: 'security' },

  { name: 'docker_guard', labels: ['docker_guard', 'docker_guard.py'],
    checks: 'Non-root USER, ENV secrets, missing HEALTHCHECK', verify: ['verify_dockerfile_security'],
    applies_when: 'docker', severity: 'error', gate_mode: 'hard', config_keys: ['exclude_paths'],
    phase: 'audit', file: 'docker_guard.py', manifest: true, planned: false, lens: 'security' },

  { name: 'check_symlinks', labels: ['check_symlinks', 'check_symlinks.js'],
    checks: 'AI IDE rule mirrors (CLAUDE.md, GEMINI.md, .cursorrules, .windsurfrules) point to AGENTS.md: symlink or identical copy', verify: ['verify_symlinks', 'verify_rule_mirrors'],
    applies_when: 'agent-os', severity: 'error', gate_mode: 'hard', config_keys: ['mirrors'],
    phase: 'audit', file: 'check_symlinks.js', manifest: true, planned: false, lens: 'architecture' },

  { name: 'check_hitl', labels: ['check_hitl', 'check_hitl.js'],
    checks: 'Explicit Human-in-the-Loop marker (`HITL:` line or `## Human checkpoint` section) in changed skills and playbooks', verify: ['verify_hitl', 'verify_human_review_checkpoints'],
    applies_when: 'agent-os', severity: 'error', gate_mode: 'hard', config_keys: ['hitl', 'exclude_paths'],
    phase: 'audit', file: 'check_hitl.js', manifest: true, planned: false, lens: 'architecture' },

  { name: 'check_data_files', labels: ['check_data_files', 'check_data_files.js'],
    checks: 'Every changed .json file parses (snapshot content, any folder); reports the file and the parse error', verify: ['verify_data_files_parse'],
    applies_when: 'agent-os', severity: 'error', gate_mode: 'hard', config_keys: [],
    phase: 'audit', file: 'check_data_files.js', manifest: true, planned: false, lens: 'correctness' },

  { name: 'check_skills', labels: ['check_skills', 'check_skills.js'],
    checks: 'SKILL.md frontmatter: non-empty lowercase `name` unique in the repository, non-empty `description` of at most 1024 characters', verify: ['verify_skill_frontmatter'],
    applies_when: 'agent-os', severity: 'error', gate_mode: 'hard', config_keys: [],
    phase: 'audit', file: 'check_skills.js', manifest: true, planned: false, lens: 'correctness' },

  { name: 'check_links', labels: ['check_links', 'check_links.js'],
    checks: 'Relative links in changed Markdown point to files present in the commit', verify: ['verify_relative_links'],
    applies_when: 'agent-os', severity: 'error', gate_mode: 'hard', config_keys: [],
    phase: 'audit', file: 'check_links.js', manifest: true, planned: false, lens: 'correctness' },

  { name: 'check_placeholders', labels: ['check_placeholders', 'check_placeholders.js'],
    checks: 'Forgotten draft placeholders in changed Markdown, YAML and JSON (double-brace slots allowed in templates/)', verify: ['verify_no_placeholders'],
    applies_when: 'agent-os', severity: 'error', gate_mode: 'hard', config_keys: [],
    phase: 'audit', file: 'check_placeholders.js', manifest: true, planned: false, lens: 'correctness' },

  { name: 'check_sql_migrations', labels: ['check_sql_migrations', 'check_sql_migrations.js'],
    checks: 'SQL migrations: applied migrations unchanged, row level security on new tables, security definer search_path, no write grants to anon, drops named', verify: ['verify_sql_migrations', 'verify_row_level_security'],
    applies_when: 'supabase|sql-migrations', severity: 'error', gate_mode: 'hard', config_keys: ['sql_migrations', 'exclude_paths', 'guard_exclude'],
    phase: 'audit', file: 'check_sql_migrations.js', manifest: true, planned: false, lens: 'security',
    since: '2.2.0', adopt: 'Needs SQL migration files (default **/supabase/migrations/**/*.sql, else set sql_migrations.paths); by default an edited applied migration, a created table without row level security, a security definer function without search_path or a write grant to anon blocks commits; drops are warnings.' },

  { name: 'check_query_efficiency', labels: ['check_query_efficiency', 'check_query_efficiency.js'],
    checks: 'N+1 heuristic for JS/TS data clients (supabase-js, drizzle, prisma, postgres, pg): awaited query calls inside loops; unbounded select(\'*\')', verify: ['verify_query_efficiency', 'verify_no_n_plus_1'],
    applies_when: 'data-client', severity: 'warning', gate_mode: 'advisory', config_keys: ['query_efficiency', 'exclude_paths', 'guard_exclude'],
    phase: 'audit', file: 'check_query_efficiency.js', manifest: true, planned: false, lens: 'performance',
    since: '2.2.0', adopt: 'Needs a JS/TS package that depends on @supabase/supabase-js, drizzle-orm, @prisma/client, postgres or pg; reports awaited query calls in loops and supabase-js select(\'*\') without a limit as warnings, which do not block commits unless query_efficiency.severities raises them to error.' },

  { name: 'check_mcp_contracts', labels: ['check_mcp_contracts', 'check_mcp_contracts.js'],
    checks: 'MCP tool registrations declare an input schema; when configured, schemas come from contracts modules (no inline zod) and tool files import no data client', verify: ['verify_mcp_contracts'],
    applies_when: 'mcp', severity: 'error', gate_mode: 'hard', config_keys: ['mcp_contracts', 'exclude_paths', 'guard_exclude'],
    phase: 'audit', file: 'check_mcp_contracts.js', manifest: true, planned: false, lens: 'architecture',
    since: '2.2.0', adopt: 'Needs a JS/TS package that depends on @modelcontextprotocol/sdk; by default a tool registered without an input schema blocks commits; the contracts-module and data-client rules apply only when mcp_contracts configures them.' },

  { name: 'check_journal', labels: ['check_journal', 'check_journal.js'],
    checks: 'Journal: one entry per audited SDD change in docs/Journal/<year>/ (`npx clckernel journal <change>` creates it; Context, Decision, Alternatives, Consequences; journal.max_lines)', verify: ['verify_journal_entry'],
    applies_when: 'always', severity: 'error', gate_mode: 'hard', config_keys: ['journal', 'exclude_paths', 'guard_exclude'],
    phase: 'audit', file: 'check_journal.js', manifest: false, planned: false, lens: 'correctness',
    since: '2.3.0', adopt: 'Blocks a commit when an SDD change audited on the current HEAD (sdds/<change>/audit-receipt*.json) has no journal entry in docs/Journal/<year>/ (journal.dir), and when a staged entry has an invalid name, sections or length; best adopted between changes; skipped where sdds/ is absent (CI, a fresh clone), since the receipts are local.' },

  { name: 'check_risk_spec', labels: ['check_risk_spec', 'check_risk_spec.js'],
    checks: 'High-risk staged files (CI, migrations, auth and payment paths, .env files, the harness) are named by a local spec in sdds/ (risk.paths, risk.ignore, risk.specs)', verify: ['verify_risk_spec'],
    applies_when: 'always', severity: 'error', gate_mode: 'hard', config_keys: ['risk', 'exclude_paths', 'guard_exclude'],
    phase: 'audit', file: 'check_risk_spec.js', manifest: false, planned: false, lens: 'security',
    since: '2.4.0', adopt: 'Blocks a commit when a staged high-risk file (path-based: CI, migrations, auth and payment paths, .env files, the harness; risk.paths replaces the list) is not named by a spec in sdds/*/01-spec.md or sdds/*/spec.md (risk.specs); it checks that a spec names the file, not its quality or a human approval; skipped after the commit (CI), since the specs are local.' },

  { name: 'ruff', labels: ['ruff'],
    checks: 'Python linter (external CLI)', verify: ['verify_python_lint'],
    applies_when: 'backend', severity: 'warning', gate_mode: 'advisory', config_keys: [],
    phase: 'test', file: null, manifest: true, planned: false, lens: 'correctness' },

  { name: 'pytest', labels: ['pytest'],
    checks: 'Test runner (external CLI)', verify: ['verify_test_coverage'],
    applies_when: 'backend', severity: 'warning', gate_mode: 'advisory', config_keys: [],
    phase: 'test', file: null, manifest: true, planned: false, lens: 'correctness' },

  { name: 'tsc', labels: ['tsc'],
    checks: 'TypeScript typecheck (external)', verify: ['verify_typescript_types'],
    applies_when: 'frontend', severity: 'error', gate_mode: 'hard', config_keys: [],
    phase: 'test', file: null, manifest: true, planned: false, lens: 'correctness' },

  { name: 'lint', labels: ['lint', 'lint-staged'],
    checks: 'lint-staged (external)', verify: ['verify_lint_staged'],
    applies_when: 'frontend', severity: 'warning', gate_mode: 'advisory', config_keys: [],
    phase: 'test', file: null, manifest: true, planned: false, lens: 'correctness' },

  { name: 'graphify', labels: ['graphify'],
    checks: 'Memory graph (external, graceful-skip)', verify: ['verify_memory_graph'],
    applies_when: 'always', severity: 'warning', gate_mode: 'advisory', config_keys: [],
    phase: 'review', file: null, manifest: false, planned: false, lens: 'architecture' },

  { name: 'gentle_ai_review', labels: ['gentle_ai_review', 'gentle-ai'],
    checks: 'Native bounded review gate (external, graceful-skip)', verify: ['verify_rdd_review_gate'],
    applies_when: 'always', severity: 'error', gate_mode: 'hard', config_keys: [],
    phase: 'review', file: null, manifest: false, planned: false, lens: 'architecture' },

  { name: 'check_openapi_drift', labels: ['check_openapi_drift', 'check_openapi_drift.py'],
    checks: 'FastAPI OpenAPI schema drift vs app routes', verify: ['verify_openapi_drift'],
    applies_when: 'fastapi', severity: 'error', gate_mode: 'hard', config_keys: ['exclude_paths'],
    phase: 'audit', file: 'check_openapi_drift.py', manifest: true, planned: true, lens: 'correctness' },

  { name: 'check_db_efficiency', labels: ['check_db_efficiency', 'check_db_efficiency.py'],
    checks: 'N+1 heuristic: ORM-like calls inside loops (Python AST)', verify: ['verify_db_efficiency', 'verify_no_n_plus_1'],
    applies_when: 'django|sqlalchemy', severity: 'error', gate_mode: 'hard', config_keys: ['exclude_paths'],
    phase: 'audit', file: 'check_db_efficiency.py', manifest: true, planned: false, lens: 'performance' },

  { name: 'check_observability', labels: ['check_observability', 'check_observability.py'],
    checks: 'structlog structured logging; bare print/logger ban', verify: ['verify_structured_logging'],
    applies_when: 'backend', severity: 'warning', gate_mode: 'advisory', config_keys: ['exclude_paths'],
    phase: 'audit', file: 'check_observability.py', manifest: true, planned: true, lens: 'performance' },
];

// Freeze the registry so config validation and generation can rely on it.
Object.freeze(SAFEGUARD_CATALOG);
for (const entry of SAFEGUARD_CATALOG) {
  Object.freeze(entry.labels);
  Object.freeze(entry.verify);
  Object.freeze(entry.config_keys);
  Object.freeze(entry);
}

/** Valid value sets exported for validators (src/config.js, tests). */
const VALID_SEVERITIES = ['error', 'warning', 'advisory'];
const VALID_GATE_MODES = ['hard', 'advisory'];
const VALID_PHASES = ['audit', 'test', 'review', 'handover'];
const VALID_APPLIES_WHEN = [
  'always', 'frontend', 'backend', 'fastapi', 'django', 'django|sqlalchemy',
  'celery', 'redis', 'postgresql', 'docker', 'frontend,backend', 'backend,fastapi,django',
  'agent-os', 'frontend,backend,agent-os',
  'supabase|sql-migrations', 'data-client', 'mcp',
];

/** The 4 RDD lenses guard results are grouped into */
const VALID_LENSES = ['correctness', 'security', 'architecture', 'performance'];

/** Normalize an input label for catalog lookup. */
function normalizeLabel(name) {
  return typeof name === 'string' ? name.trim().toLowerCase() : '';
}

/**
 * Resolve a guard name (or any alias label) to its catalog entry.
 * @param {string} name - entry name or alias label (e.g. 'check_custom.js', 'lint-staged')
 * @returns {object|null} the catalog entry, or null when unknown
 */
function applyTo(name) {
  const key = normalizeLabel(name);
  if (!key) return null;
  for (const entry of SAFEGUARD_CATALOG) {
    if (entry.labels.includes(key)) return entry;
  }
  return null;
}

/** Catalog default severity for a guard name/label; null when unknown. */
function severityFor(name) {
  const entry = applyTo(name);
  return entry ? entry.severity : null;
}

/** Catalog default gate mode for a guard name/label; null when unknown. */
function gateFor(name) {
  const entry = applyTo(name);
  return entry ? entry.gate_mode : null;
}

/** RDD review lens a guard's results are grouped into; null when unknown. */
function lensFor(name) {
  const entry = applyTo(name);
  return entry ? entry.lens : null;
}

/**
 * Tool descriptor of a bundled catalog guard, for `--add-guards` on any stack: the entry's .js file when it has one
 * (Node always runs: the CLI is npx), else its .py file. null for a name that
 * is not an entry, an external CLI (file null) or a planned guard.
 * @param {string} name - Guard name (entry name, not an alias)
 * @returns {{name: string, language: string, path: string, command: string, description: string}|null}
 */
function bundledGuard(name) {
  const entry = SAFEGUARD_CATALOG.find((e) => e.name === name);
  if (!entry || !entry.file || entry.planned) return null;
  const files = entry.file.split('+');
  const file = files.find((f) => f.endsWith('.js')) || files[0];
  const language = file.endsWith('.js') ? 'js' : 'py';
  return {
    name: entry.name,
    language,
    path: file,
    command: `${language === 'js' ? 'node' : 'python3'} tools/${file}`,
    description: entry.checks,
  };
}

module.exports = {
  bundledGuard,
  SAFEGUARD_CATALOG,
  VALID_SEVERITIES,
  VALID_GATE_MODES,
  VALID_PHASES,
  VALID_APPLIES_WHEN,
  VALID_LENSES,
  applyTo,
  severityFor,
  gateFor,
  lensFor,
};