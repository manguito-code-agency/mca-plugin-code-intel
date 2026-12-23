import { excludeLines } from "./exclude.mjs";
import { kitContext } from "./kit.mjs";
import { loadManifest, packageSpec, toolRequirements } from "./manifest.mjs";
import { workspaceRepos } from "./repos.mjs";
import { excludeReport } from "./report.mjs";
import { resolveProgram } from "./run.mjs";
import { trustWarning } from "./serena-trust.mjs";

export function runCheck({
  env,
  platform = process.platform,
  log,
  resolve = resolveProgram,
}) {
  const { workspace, choices, serena } = kitContext(env);
  if (workspace === null) {
    log(
      "Run this through the kit: node .agents/core/bin/mca.mjs plugin code-intel test",
    );
    return 1;
  }
  const manifest = loadManifest();
  log("Connectors:");
  for (const name of serena ? ["codegraph", "serena"] : ["codegraph"]) {
    log(`  ${name}: pinned to ${packageSpec(manifest, name)}`);
  }
  log("Programs (looked up, not started):");
  const found = toolRequirements(manifest, platform, choices).map(
    ({ name }) => {
      const ok = resolve(name, { env, workspace, platform }) !== null;
      log(`  ${name}: ${ok ? "found" : "not found"}`);
      return ok;
    },
  );
  const warning = serena ? trustWarning(env) : null;
  if (warning !== null) log(warning);
  const repos = workspaceRepos(workspace);
  log(`Repos: ${repos.length}`);
  const excluded = excludeReport(repos, {
    write: false,
    lines: excludeLines(serena),
  });
  excluded.forEach((item) => log(item.line));
  const ok = found.every(Boolean) && excluded.every((item) => item.ok);
  log(ok ? "Test passed." : "Test failed, see above.");
  return ok ? 0 : 1;
}
