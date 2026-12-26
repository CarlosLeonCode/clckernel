---
change: fix-mcp-tool-calls
date: 2026-12-25T18:01:54Z
---

# fix-mcp-tool-calls

## Context
`check_mcp_contracts` took any `<x>.tool("name", …)` with two or more arguments for an MCP tool registration.
`registerTool` is specific to the SDK, but `tool` is a common method name: in a package that depends on
`@modelcontextprotocol/sdk`, `bin.tool('sips', ['-g', 'all'])` was reported as a tool without an input schema and
blocked the commit (#13).

## Decision
Invariant: a `.tool(…)` call is a registration only when it shows a sign of MCP. The sign is its last argument, which
is the SDK's callback:

- a literal (string, template, number, array, object, regex, `true`/`false`/`null`) is never the callback, in any
  file, also in one that imports the SDK;
- an inline function (`function`, an arrow, their `async` forms; parentheses and casts are looked through) is a
  registration in any file, so a module that receives the server as a parameter is still checked;
- anything else (a name, a member, a call such as `wrap(handler)`) is a registration only when the file imports from
  `@modelcontextprotocol/`: a value import, a type-only import or `require`.

`registerTool` is unchanged. `data_client` still depends on the file having a registration, so it follows the rule.

## Alternatives
- **Require an SDK import for every `.tool(…)`.** Rejected: it would stop checking files that receive the server as
  a parameter and register tools with inline handlers, which are caught today.
- **Recognize the receiver by name (`server`, `mcp`).** Rejected: names vary between projects in both directions.
- **Drop the deprecated `tool()` API.** Rejected: the SDK still ships it and projects use it.

## Consequences
Calls of other libraries that pass data last are no longer reported. Two cases remain. A `.tool("name", handler)`
with a handler passed by name, in a file without an SDK import, was reported and now is not. A `.tool("name", () => …)`
of another library is still taken for a registration. Following the server through a local re-export stays out of
scope.
