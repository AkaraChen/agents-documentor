#!/usr/bin/env node

import { cpSync, existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

function parseNodeVersion(version) {
  const [major = 0, minor = 0] = version.split(".").map((part) => Number(part));
  return { major, minor };
}

function supportsTsExecution({ major, minor }) {
  return major > 22 || (major === 22 && minor >= 6);
}

function needsExperimentalFlag({ major, minor }) {
  return major < 22 || (major === 22 && minor < 18);
}

function resolveDependencyNodeModules(packageRoot) {
  const candidates = [
    path.join(packageRoot, "node_modules"),
    path.dirname(packageRoot)
  ];

  for (const candidate of candidates) {
    if (existsSync(path.join(candidate, "meow"))) {
      return candidate;
    }
  }

  return candidates[0];
}

function ensureRuntimeMirror(packageRoot) {
  const runtimeRoot = path.join(os.tmpdir(), "agents-documentor-runtime");
  const runtimeDir = path.join(runtimeRoot, "current");
  const runtimeSrcDir = path.join(runtimeDir, "src");
  const runtimeNodeModules = path.join(runtimeDir, "node_modules");

  rmSync(runtimeDir, { recursive: true, force: true });
  mkdirSync(runtimeDir, { recursive: true });

  cpSync(path.join(packageRoot, "src"), runtimeSrcDir, { recursive: true });
  writeFileSync(path.join(runtimeDir, "package.json"), '{"type":"module"}\n');

  const dependencyNodeModules = resolveDependencyNodeModules(packageRoot);
  if (existsSync(dependencyNodeModules)) {
    symlinkSync(dependencyNodeModules, runtimeNodeModules, "dir");
  }

  return path.join(runtimeSrcDir, "main.ts");
}

const nodeVersion = parseNodeVersion(process.versions.node);
if (!supportsTsExecution(nodeVersion)) {
  console.error("agents-documentor requires Node.js >= 22.6.0 to run TypeScript directly.");
  process.exit(1);
}

const thisFile = fileURLToPath(import.meta.url);
const thisDir = path.dirname(thisFile);
const packageRoot = path.resolve(thisDir, "..");
const entrypoint = ensureRuntimeMirror(packageRoot);

const childArgs = [];
if (needsExperimentalFlag(nodeVersion)) {
  childArgs.push("--experimental-strip-types");
}
childArgs.push(entrypoint, ...process.argv.slice(2));

const result = spawnSync(process.execPath, childArgs, { stdio: "inherit" });

if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}

if (typeof result.status === "number") {
  process.exit(result.status);
}

process.exit(1);
