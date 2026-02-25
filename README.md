# agents-documentor

Generate and maintain `CLAUDE.md` / `AGENTS.md` across polyglot monorepos by orchestrating Claude Code and Codex.

## What it does

- Scans a repository for language targets (`js-ts`, `rust`)
- Builds generation tasks per target directory
- Runs agent tasks with concurrency (subdirectories first, root last)
- Supports monorepo root indexing of child docs
- Optionally links `AGENTS.md -> CLAUDE.md`

## Requirements

- Node.js 22.6+ (22.18+ recommended)
- `pnpm`
- At least one agent CLI installed:
  - `claude`
  - `codex`

## Install

Global install directly from GitHub:

```bash
npm install -g github:AkaraChen/agents-documentor
# or
pnpm add -g github:AkaraChen/agents-documentor
```

After install:

```bash
agents-documentor --help
```

The same command is also provided in `package.json` script:

```bash
npm run install:github
```

Local development install:

```bash
pnpm install
pnpm typecheck
```

Run from source with Node's TypeScript stripping:

```bash
node --experimental-strip-types src/main.ts generate
```

## Usage

```bash
agents-documentor [scan|generate] [options]
```

### Common commands

```bash
# Dry-run target discovery and command preview
pnpm scan

# Generate docs for current repository
pnpm generate

# Generate with both agents
pnpm dev -- generate --agents claude,codex

# Generate only for JS/TS targets
pnpm dev -- generate --languages js-ts

# Use native mode (Codex writes AGENTS.md)
pnpm dev -- generate --doc-mode native
```

### CLI options

- `--repo, -C` Repository path (default: cwd)
- `--agents, --agent` Comma-separated agents (`claude,codex`)
- `--languages, --language` Comma-separated languages (`js-ts,rust`)
- `--doc-mode` `native|claude`
- `--dry-run` Print commands only
- `--timeout-ms` Timeout per task (default: `300000`)
- `--concurrency` Parallel subdirectory tasks (default: `2`)
- `--link-agents` Auto create `AGENTS.md -> CLAUDE.md` symlink
- `--no-link-agents` Disable symlink creation
- `--force-link-agents` Replace conflicting `AGENTS.md` while linking
- `--verbose` More logs

## How it works

1. **Discovery**: detectors find candidate directories (`package.json`, Cargo crates)
2. **Merge**: language hits merge into per-directory targets
3. **Task build**: one task per `(target directory, agent)`
4. **Execution**: subdirectories run with concurrency limit; root runs after
5. **Linking**: if enabled, creates/repairs `AGENTS.md` symlink to `CLAUDE.md`

## Project structure

- `bin/agents-documentor.js` CLI launcher (Node native TS execution)
- `src/main.ts` CLI entrypoint
- `src/core/discovery.ts` target discovery and task construction
- `src/core/execution.ts` command execution, concurrency, symlink handling
- `src/agents/cc.ts` Claude Code adapter
- `src/agents/codex.ts` Codex adapter
- `src/prompts/claude-init.ts` shared prompt builder
- `src/languages/` language detectors

## License

MIT
