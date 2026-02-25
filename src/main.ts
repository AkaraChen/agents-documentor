#!/usr/bin/env node

import { parseCliOptions } from "./cli/options.ts";
import {
  buildTasks,
  detectTargets,
  ensureMonorepoRootTarget,
  getAdapters,
  getDetectors,
  mergeTargets,
  printScanReport,
  resolveRepoRoot
} from "./core/discovery.ts";
import { assertAdaptersAvailable, runTasksWithRootLast } from "./core/execution.ts";

async function main(): Promise<void> {
  const options = parseCliOptions(process.argv.slice(2));
  const repoRoot = await resolveRepoRoot(options.repo);

  const detectors = getDetectors(options.languages);
  const languageTargets = await detectTargets(repoRoot, detectors, options.verbose);
  const mergedTargets = mergeTargets(repoRoot, languageTargets);
  const isMonorepo = mergedTargets.length > 1;
  const targets = ensureMonorepoRootTarget(repoRoot, mergedTargets, isMonorepo);

  if (options.command === "scan") {
    printScanReport(repoRoot, targets, isMonorepo);
    return;
  }

  const adapters = getAdapters(options.agents);
  await assertAdaptersAvailable(adapters);

  const tasks = buildTasks({
    repoRoot,
    targets,
    adapters,
    isMonorepo,
    docMode: options.docMode
  });

  if (tasks.length === 0) {
    console.log("No generation target found.");
    return;
  }

  console.log(
    `Generating docs for ${tasks.length} task(s) across ${targets.length} directory(ies).` +
      ` monorepo=${isMonorepo} docMode=${options.docMode} dryRun=${options.dryRun}`
  );

  const results = await runTasksWithRootLast(tasks, {
    repoRoot,
    docMode: options.docMode,
    dryRun: options.dryRun,
    timeoutMs: options.timeoutMs,
    concurrency: options.concurrency,
    linkAgents: options.linkAgents,
    forceLinkAgents: options.forceLinkAgents,
    verbose: options.verbose
  });

  const failed = results.filter((result) => !result.ok);
  const succeeded = results.length - failed.length;
  console.log(`Completed. succeeded=${succeeded} failed=${failed.length}`);

  if (failed.length > 0) {
    for (const failure of failed) {
      console.error(`FAILED ${failure.agent}@${failure.dir}: ${failure.message}`);
    }
    process.exitCode = 1;
  }
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(message);
  process.exitCode = 1;
});
