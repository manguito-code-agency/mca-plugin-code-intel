import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { kitContext } from "./kit.mjs";
import {
  connector,
  loadManifest,
  packageSpec,
  toolRequirements,
} from "./manifest.mjs";
import { excludeLines } from "./exclude.mjs";
import { lstat, readPlain, workspaceRepos } from "./repos.mjs";
import { excludeReport } from "./report.mjs";
import { resolveProgram, run, trimmedEnv } from "./run.mjs";
import { trustWarning } from "./serena-trust.mjs";
import { clean } from "./text.mjs";

export const CHECK_TIMEOUT_MS = 10_000;
export const INDEX_TIMEOUT_MS = 30 * 60_000;
export const STATUS_TIMEOUT_MS = 10 * 60_000;
const STATUS_OUTPUT_LIMIT = 262_144;
const GIT_INDEX_BYTES = 67_108_864;
const SHIPPED = ".codegraph/codegraph.db";

function facts(manifest, serena) {
  const lines = [
    "Tools and licences (downloaded when first used, not shipped here):",
    `  CodeGraph, ${packageSpec(manifest, "codegraph")}: MIT, https://github.com/colbymchenry/codegraph`,
  ];
  if (serena) {
    lines.push(
      `  Serena, ${packageSpec(manifest, "serena")}: GPL-3.0-or-later, https://github.com/oraios/serena`,
      "  Opening a repo with Serena can run its build files. Open only repos you trust.",
    );
  }
  lines.push(
    "What gets written:",
    `  in each repo: ${excludeLines(serena).join(", ")} and the matching lines in .git/info/exclude`,
    `  in your home folder: ${serena ? "~/.serena/ (settings, logs, language servers), ~/.codegraph/ and the uv and npm caches" : "~/.codegraph/ and the npm cache"}`,
    "First index:",
    "  the first run downloads CodeGraph (about 300 MB unpacked), then reads every source file of every repo once.",
    "  Small repos take seconds; very large ones several minutes. The index takes disk space in .codegraph/.",
  );
  if (serena) {
    lines.push(
      "  Serena indexes a repo when an agent first opens it, and may then download a language server.",
    );
  }
  return lines;
}

function parts(text) {
  const found = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(text);
  return found === null
    ? null
    : found.slice(1).map((part) => Number(part ?? 0));
}

export function atLeast(found, min) {
  const have = parts(found);
  const need = parts(min);
  if (have === null) return false;
  const at = need.findIndex((value, index) => value !== have[index]);
  return at === -1 || have[at] > need[at];
}

async function checkTool(requirement, context) {
  const { name, versionArg, min } = requirement;
  const program = context.resolve(name);
  const help = requirement.help?.[context.platform];
  const hint = help === undefined ? "" : ` See ${help.command ?? help.link}`;
  if (program === null) {
    return { name, program, line: `  ${name}: not found.${hint}` };
  }
  const ran = await context.start(program, [versionArg], {
    timeoutMs: CHECK_TIMEOUT_MS,
  });
  if (ran.code !== 0 || !atLeast(ran.output, min)) {
    return {
      name,
      program: null,
      line: `  ${name}: ${min} or newer is needed.${hint}`,
    };
  }
  return { name, program, line: `  ${name}: ok` };
}

function committedIndex(repo) {
  const file = join(repo.path, ".git", "index");
  try {
    if (lstat(join(repo.path, ".git"))?.isDirectory() !== true) return null;
    if (lstat(file) === undefined) return null;
    const tracked = readPlain(file, GIT_INDEX_BYTES);
    if (tracked === null) return "unchecked";
    if (tracked.toLowerCase().includes(SHIPPED)) return "shipped";
    const shortened = tracked.startsWith("DIRC") && tracked.charCodeAt(7) === 4;
    return shortened ? "unchecked" : null;
  } catch {
    return "unchecked";
  }
}

function indexState(repo) {
  const folder = lstat(join(repo.path, ".codegraph"));
  if (folder === undefined) return "absent";
  if (!folder.isDirectory()) return "unsafe";
  const database = lstat(join(repo.path, ".codegraph", "codegraph.db"));
  if (!database?.isFile()) return "absent";
  return committedIndex(repo) ?? "present";
}

function lastLine(output) {
  const lines = output.split(/[\r\n]+/).filter((line) => line.trim() !== "");
  return clean(lines.at(-1) ?? "no output", 160);
}

function failure(ran) {
  return ran.timedOut ? "stopped at the time limit" : lastLine(ran.output);
}

function codegraph(context, npx, args, limits) {
  const spec = packageSpec(context.manifest, "codegraph");
  return context.start(npx, [`--prefix=${context.cwd}`, "-y", spec, ...args], {
    ...limits,
    extra: {
      ...connector(context.manifest, "codegraph").env,
      CODEGRAPH_FORCE_WATCH: "1",
    },
  });
}

function statusOf(output) {
  const line = output.split("\n").findLast((text) => text.startsWith("{"));
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

function isSameFolder(one, other) {
  try {
    return realpathSync(one) === realpathSync(other);
  } catch {
    return false;
  }
}

async function existing(repo, npx, context) {
  const ran = await codegraph(context, npx, ["status", "--json", repo.path], {
    timeoutMs: STATUS_TIMEOUT_MS,
    limit: STATUS_OUTPUT_LIMIT,
  });
  const answer = ran.code === 0 ? statusOf(ran.output) : null;
  if (answer === null) return "incomplete";
  const own =
    answer.initialized === true && isSameFolder(answer.projectPath, repo.path);
  if (!own) return "absent";
  if (answer.index?.rebuildInProgress) return "busy";
  return answer.index?.state === "complete" ? "complete" : "incomplete";
}

const SKIPPED = {
  unsafe: ".codegraph is not a real folder, not indexed",
  shipped:
    "its index is committed in git, so whoever wrote it controls the answers: remove .codegraph/ from the repo, then run setup again",
  unchecked:
    "could not be checked for a committed index (its git index is version 4, over 64 MiB or unreadable): if .codegraph/ is not your own, remove it and run setup again",
  busy: "another process is rebuilding its index",
};

async function build(repo, npx, context, rebuild) {
  const name = clean(repo.name);
  context.log(
    `  ${name}: ${rebuild ? "index incomplete, rebuilding" : "indexing"}...`,
  );
  const args = rebuild
    ? ["index", repo.path]
    : ["init", "--local-only", repo.path];
  const ran = await codegraph(context, npx, args, {
    timeoutMs: INDEX_TIMEOUT_MS,
  });
  if (ran.code === 0) return { ok: true, line: `  ${name}: indexed` };
  const hint = rebuild ? " (deleting its .codegraph/ starts over)" : "";
  return {
    ok: false,
    line: `  ${name}: not indexed: ${failure(ran)}${hint}`,
  };
}

async function indexRepo(repo, npx, context) {
  const name = clean(repo.name);
  if (repo.kind === "unsafe") {
    return { ok: true, line: `  ${name}: skipped, ${repo.reason}` };
  }
  const state = indexState(repo);
  const found =
    state === "present" ? await existing(repo, npx, context) : state;
  if (found === "complete") {
    return { ok: true, line: `  ${name}: already indexed` };
  }
  if (Object.hasOwn(SKIPPED, found)) {
    return { ok: false, line: `  ${name}: ${SKIPPED[found]}` };
  }
  return build(repo, npx, context, found === "incomplete");
}

async function indexAll(repos, npx, context) {
  context.log("CodeGraph index:");
  if (context.platform === "win32") {
    context.log(
      `  On Windows run this once per repo, from an empty folder: npx --prefix=. -y ${packageSpec(context.manifest, "codegraph")} init --local-only <repo>`,
    );
    return true;
  }
  if (npx === null) {
    context.log("  skipped: npx is not usable");
    return false;
  }
  let ok = true;
  for (const repo of repos) {
    const result = await indexRepo(repo, npx, context);
    context.log(result.line);
    ok = ok && result.ok;
  }
  return ok;
}

export async function runSetup({
  env,
  platform = process.platform,
  log,
  spawnRun = run,
  resolve = resolveProgram,
  temporary = tmpdir(),
}) {
  const { workspace, choices, serena } = kitContext(env);
  if (workspace === null) {
    log(
      "Run this through the kit: node .agents/core/bin/mca.mjs plugin code-intel setup",
    );
    return 1;
  }
  const manifest = loadManifest();
  const cwd = mkdtempSync(join(temporary, "code-intel-"));
  const context = {
    manifest,
    platform,
    log,
    cwd,
    resolve: (name) => resolve(name, { env, workspace, platform }),
    start: (program, args, { timeoutMs, limit, extra }) =>
      spawnRun(program, args, {
        cwd,
        timeoutMs,
        limit,
        env: trimmedEnv(env, workspace, extra),
      }),
  };
  try {
    log("Programs:");
    const tools = [];
    for (const requirement of toolRequirements(manifest, platform, choices)) {
      const tool = await checkTool(requirement, context);
      log(tool.line);
      tools.push(tool);
    }
    facts(manifest, serena).forEach((line) => log(line));
    const warning = serena ? trustWarning(env) : null;
    if (warning !== null) log(warning);
    const repos = workspaceRepos(workspace);
    log(`Repos: ${repos.length}`);
    const excluded = excludeReport(repos, {
      write: true,
      lines: excludeLines(serena),
    });
    excluded.forEach((item) => log(item.line));
    const npx = tools.find((tool) => tool.name === "npx")?.program ?? null;
    if (repos.length === 0) {
      log(
        "Nothing was indexed: neither this workspace nor a folder directly under it is a git repo.",
      );
    }
    const indexed =
      repos.length === 0 ? true : await indexAll(repos, npx, context);
    const ready = tools.every((tool) => tool.program !== null);
    const ok = ready && indexed && excluded.every((item) => item.ok);
    log(ok ? "Setup finished." : "Setup finished with problems, listed above.");
    return ok ? 0 : 1;
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
