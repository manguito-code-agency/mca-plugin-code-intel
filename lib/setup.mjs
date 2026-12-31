import { mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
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
import { trackedNames } from "./git-index.mjs";
import { lstat, readPlainBytes, workspaceRepos } from "./repos.mjs";
import { excludeReport } from "./report.mjs";
import { resolveProgram, run, trimmedEnv } from "./run.mjs";
import { trustWarning } from "./serena-trust.mjs";
import { clean } from "./text.mjs";

export const CHECK_TIMEOUT_MS = 10_000;
export const INDEX_TIMEOUT_MS = 30 * 60_000;
export const STATUS_TIMEOUT_MS = 10 * 60_000;
const STATUS_OUTPUT_LIMIT = 262_144;
const GIT_INDEX_BYTES = 67_108_864;
const SHIPPED = ".codegraph/";

class Stopped extends Error {}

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
    "Download: the first run gets CodeGraph, about 300 MB once unpacked.",
  );
  if (serena) {
    lines.push(
      "  Serena downloads when its server first starts, with Python 3.13 if you lack it. Language servers follow when a repo is opened.",
    );
  }
  lines.push(
    `Writes: in each repo ${excludeLines(serena).join(", ")} and lines in .git/info/exclude.`,
    `  In your home folder ${serena ? "~/.serena/ (settings, logs, language servers), ~/.codegraph/ and the uv and npm caches" : "~/.codegraph/ and the npm cache"}.`,
  );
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

function tracksIndex(data) {
  const names = trackedNames(data);
  if (names === null) {
    return data.toString("latin1").toLowerCase().includes(SHIPPED);
  }
  return names.some((name) => `${name}/`.toLowerCase().startsWith(SHIPPED));
}

function committedIndex(repo) {
  const file = join(repo.path, ".git", "index");
  try {
    if (lstat(join(repo.path, ".git"))?.isDirectory() !== true) return null;
    if (lstat(file) === undefined) return null;
    const data = readPlainBytes(file, GIT_INDEX_BYTES);
    if (data === null) return "unchecked";
    if (tracksIndex(data)) return "shipped";
    const shortened = data.toString("latin1", 0, 4) === "DIRC" && data[7] === 4;
    return shortened ? "unchecked" : null;
  } catch {
    return "unchecked";
  }
}

function indexState(repo) {
  const folder = join(repo.path, ".codegraph");
  const stat = lstat(folder);
  if (stat === undefined) return "absent";
  if (!stat.isDirectory()) return "unsafe";
  const committed = committedIndex(repo);
  if (committed !== null) return committed;
  if (holdsLink(folder)) return "linked";
  const database = lstat(join(folder, "codegraph.db"));
  if (database === undefined) return "absent";
  return database.isFile() ? "present" : "linked";
}

function holdsLink(folder) {
  return readdirSync(folder, { withFileTypes: true }).some((entry) =>
    entry.isSymbolicLink(),
  );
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
  linked:
    ".codegraph holds a link or its index is not a plain file, not indexed: remove .codegraph/, then run setup again",
  shipped:
    "files under .codegraph/ are committed in git, so whoever wrote them controls the index: remove .codegraph/ from the repo, then run setup again",
  unchecked:
    "could not be checked for committed index files (its git index is version 4, over 64 MiB or unreadable): if .codegraph/ is not your own, remove it and run setup again",
  busy: "another process is rebuilding its index",
};

async function build(repo, npx, context, rebuild) {
  context.write(rebuild ? "index incomplete, rebuilding... " : "indexing... ");
  const args = rebuild
    ? ["index", repo.path]
    : ["init", "--local-only", repo.path];
  const ran = await codegraph(context, npx, args, {
    timeoutMs: INDEX_TIMEOUT_MS,
  });
  if (ran.code === 0) return { ok: true, indexed: true, text: "indexed" };
  const hint = rebuild ? " (deleting its .codegraph/ starts over)" : "";
  return { ok: false, text: `not indexed: ${failure(ran)}${hint}` };
}

function skipped(found) {
  return Object.hasOwn(SKIPPED, found)
    ? { ok: false, text: SKIPPED[found] }
    : null;
}

async function indexRepo(repo, npx, context) {
  const state = indexState(repo);
  const found =
    state === "present" ? await existing(repo, npx, context) : state;
  if (found === "complete") {
    return { ok: true, indexed: true, text: "already indexed" };
  }
  return skipped(found) ?? build(repo, npx, context, found === "incomplete");
}

function indexer(npx, context) {
  if (context.platform === "win32") {
    context.log(
      `On Windows run this once per repo, from an empty folder: npx --prefix=. -y ${packageSpec(context.manifest, "codegraph")} init --local-only <repo>`,
    );
    return async (repo) =>
      skipped(indexState(repo)) ?? {
        ok: true,
        text: "index it with that command",
      };
  }
  if (npx === null) {
    context.log("Indexing skipped: npx is not usable");
    return async () => ({ ok: false, text: "not indexed" });
  }
  return (repo) => indexRepo(repo, npx, context);
}

async function attempt(index, repo) {
  if (repo.kind === "unsafe") return { ok: true, text: "" };
  try {
    return await index(repo);
  } catch (error) {
    if (error instanceof Stopped) throw error;
    return { ok: false, text: `not indexed: ${clean(error.message, 160)}` };
  }
}

async function indexAll(excluded, npx, context) {
  context.log(
    `Repos: ${excluded.length}, one at a time. Small ones take seconds, very large ones several minutes.`,
  );
  const index = indexer(npx, context);
  let ok = true;
  let indexed = false;
  for (const item of excluded) {
    context.write(`  ${clean(item.repo.name)}: `);
    if (item.note !== "") context.write(item.note);
    if (item.note !== "" && item.repo.kind !== "unsafe") context.write("; ");
    const result = await attempt(index, item.repo);
    context.write(`${result.text}\n`);
    ok = ok && result.ok && item.ok;
    indexed = indexed || result.indexed === true;
  }
  return { ok, indexed };
}

function closing(ok, indexed) {
  if (!ok) return "code-intel: setup finished with problems, listed above.";
  if (!indexed) return "code-intel: nothing was indexed, see above.";
  return "code-intel is ready. Open a new agent session to use it.";
}

function discard(folder, log) {
  try {
    rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    log(`code-intel: could not remove the temporary folder ${folder}`);
  }
}

export async function runSetup({
  env,
  platform = process.platform,
  log,
  write = (text) => process.stdout.write(text),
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
    write,
    cwd,
    resolve: (name) => resolve(name, { env, workspace, platform }),
    start: async (program, args, { timeoutMs, limit, extra }) => {
      const ran = await spawnRun(program, args, {
        cwd,
        timeoutMs,
        limit,
        env: trimmedEnv(env, workspace, extra),
      });
      if (ran.stopped) throw new Stopped();
      return ran;
    },
  };
  try {
    log("code-intel setup");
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
    const excluded = excludeReport(repos, {
      write: true,
      lines: excludeLines(serena),
    });
    const npx = tools.find((tool) => tool.name === "npx")?.program ?? null;
    if (repos.length === 0) {
      log(
        "Nothing was indexed: neither this workspace nor a folder directly under it is a git repo.",
      );
    }
    const done =
      repos.length === 0
        ? { ok: true, indexed: false }
        : await indexAll(excluded, npx, context);
    const ok = done.ok && tools.every((tool) => tool.program !== null);
    log(closing(ok, done.indexed));
    return ok ? 0 : 1;
  } catch (error) {
    if (!(error instanceof Stopped)) throw error;
    log(
      "\ncode-intel: stopped. Run setup again; an unfinished index is rebuilt.",
    );
    return 130;
  } finally {
    discard(cwd, log);
  }
}
