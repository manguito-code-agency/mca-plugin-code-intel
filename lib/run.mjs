import { spawn } from "node:child_process";
import { accessSync, constants, realpathSync, statSync } from "node:fs";
import { delimiter, isAbsolute, join, relative, sep } from "node:path";

const KEPT = [
  "HOME",
  "USER",
  "LOGNAME",
  "USERNAME",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "PROGRAMDATA",
  "SYSTEMROOT",
  "SYSTEMDRIVE",
  "PATHEXT",
  "TEMP",
  "TMP",
  "TMPDIR",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "XDG_CACHE_HOME",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
];
export const OUTPUT_LIMIT = 16_384;
export const PIPE_GRACE_MS = 200;
const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"];

function isInside(path, folder) {
  const rest = relative(folder, path);
  return rest !== ".." && !rest.startsWith(`..${sep}`) && !isAbsolute(rest);
}

function safeEntries(env, workspace) {
  const root = realpathSync(workspace);
  return (env.PATH ?? "").split(delimiter).filter((entry) => {
    if (!isAbsolute(entry)) return false;
    try {
      return !isInside(realpathSync(entry), root);
    } catch {
      return false;
    }
  });
}

export function resolveProgram(name, { env, workspace, platform }) {
  const root = realpathSync(workspace);
  const endings = platform === "win32" ? [".exe", ".com"] : [""];
  for (const entry of safeEntries(env, workspace)) {
    for (const ending of endings) {
      const path = join(entry, `${name}${ending}`);
      try {
        accessSync(path, constants.X_OK);
        if (statSync(path).isFile() && !isInside(realpathSync(path), root)) {
          return path;
        }
      } catch {
        continue;
      }
    }
  }
  return null;
}

export function trimmedEnv(env, workspace, extra = {}) {
  const kept = KEPT.filter((name) => env[name] !== undefined).map((name) => [
    name,
    env[name],
  ]);
  return {
    ...Object.fromEntries(kept),
    PATH: safeEntries(env, workspace).join(delimiter),
    ...extra,
  };
}

function killTree(child, platform) {
  try {
    if (platform === "win32") child.kill("SIGKILL");
    else process.kill(-child.pid, "SIGKILL");
  } catch {
    child.kill("SIGKILL");
  }
}

export function run(program, args, options) {
  const { env, cwd, timeoutMs, limit = OUTPUT_LIMIT } = options;
  return new Promise((done) => {
    const platform = process.platform;
    const child = spawn(program, args, {
      env,
      cwd,
      detached: platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    let timedOut = false;
    let stopped = false;
    const keep = (chunk) => {
      output = (output + chunk).slice(-limit);
    };
    let grace = null;
    let settled = false;
    const stop = () => killTree(child, platform);
    const interrupted = () => {
      stopped = true;
      stop();
      finishSoon(null);
    };
    const finish = (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(grace);
      SIGNALS.forEach((name) => process.off(name, interrupted));
      child.stdout.destroy();
      child.stderr.destroy();
      child.unref();
      done({ code, output, timedOut, ...(stopped && { stopped }) });
    };
    const finishSoon = (code) => {
      clearTimeout(grace);
      grace = setTimeout(() => finish(code), PIPE_GRACE_MS);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
      finishSoon(null);
    }, timeoutMs);
    SIGNALS.forEach((name) => process.once(name, interrupted));
    child.stdout.setEncoding("utf8").on("data", keep);
    child.stderr.setEncoding("utf8").on("data", keep);
    child.on("error", () => finish(null));
    child.on("exit", finishSoon);
    child.on("close", finish);
  });
}
