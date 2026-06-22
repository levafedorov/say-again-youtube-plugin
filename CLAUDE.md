# Say Again YouTube Plugin — Claude Instructions

## MCP Usage Rules

When uncertain how to use a library, framework, or API — **always look it up via MCP before writing code**. Do not rely on training data for API details, config options, or version-specific behavior.

**Decision tree:**
1. If a dedicated MCP exists for the technology → use it (e.g. `mcp__supabase__search_docs` for Supabase, `mcp__zod__*` for Zod v4)
2. If no dedicated MCP exists → use `mcp__context7__resolve-library-id` + `mcp__context7__query-docs` (context7)
3. Only fall back to web search if neither MCP has the answer

**Available MCPs and what they cover:**
- `mcp__supabase__*` — Supabase database, auth, edge functions, migrations
- `mcp__zod__*` (tool name may vary) — Zod v4 schema API, validation patterns
- `mcp__context7__*` — everything else: Express, TypeScript, Hono, pnpm, etc.
