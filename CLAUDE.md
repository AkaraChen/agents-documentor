# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Development Commands

- **Build:** `pnpm build` (compiles TypeScript to `dist/`)
- **Development:** `pnpm dev` (runs via tsx without building)
- **Scan:** `pnpm scan` (dry-run discovery of targets)
- **Generate:** `pnpm generate` (generates docs for current repo)

Package manager: pnpm (specified in packageManager field)

## Architecture Overview

**agents-documentor** is a CLI tool that generates and maintains CLAUDE.md / AGENTS.md files across polyglot monorepos. It orchestrates AI agents (Claude Code, Codex) to analyze codebase directories and produce context documentation.

### Core Flow

1. **Discovery** (`src/core/discovery.ts`): Scans repository for language-specific targets using detectors
2. **Task Building**: Creates agent tasks for each directory target
3. **Execution** (`src/core/execution.ts`): Runs agent commands with concurrency control, processing subdirectories first, then root
4. **Linking**: Optionally creates AGENTS.md symlinks to CLAUDE.md

### Language Detectors

Detectors identify directories needing documentation:
- **JsTsDetector** (`src/languages/js.ts`): Finds directories with `package.json`
- **RustDetector** (`src/languages/rust.ts`): Finds Cargo workspace crates via `cargo metadata`

Detectors return `LanguageTarget[]` which gets merged into `DirectoryTarget[]` (supports multiple languages per directory).

### Agent Adapters

Adapters translate targets into agent-specific commands:
- **ClaudeCodeAdapter** (`src/agents/cc.ts`): Uses `claude -p --permission-mode bypassPermissions`
- **CodexAdapter** (`src/agents/codex.ts`): Uses `codex exec --sandbox workspace-write`

Both adapters use the same prompt builder (`src/prompts/claude-init.ts`) but output different filenames based on `docMode`.

### Monorepo Handling

- Auto-detects monorepo when multiple targets found
- Root target added automatically for monorepos (generates index of child docs)
- Child doc paths passed to root prompt for cross-referencing
- Concurrency limit applies to subdirectories only; root runs sequentially after

### Key Files

- `src/main.ts`: CLI entry, orchestrates scan → tasks → execution
- `src/cli/options.ts`: meow-based argument parsing with validation
- `src/core/types.ts`: Core interfaces (CliOptions, DirectoryTarget, AgentTask)
- `src/agents/types.ts`: Agent adapter interface
- `src/languages/types.ts`: Language detector interface
