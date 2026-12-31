import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readSync,
} from "node:fs";
import { basename, join } from "node:path";

const POINTER_BYTES = 4096;
const FOLLOW_NOTHING =
  constants.O_RDONLY |
  (constants.O_NOFOLLOW ?? 0) |
  (constants.O_NONBLOCK ?? 0);

export const lstat = (path) => lstatSync(path, { throwIfNoEntry: false });

export function readPlainBytes(path, maxBytes) {
  const fd = openSync(path, FOLLOW_NOTHING);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > maxBytes) return null;
    const buffer = Buffer.alloc(stat.size);
    const length = readSync(fd, buffer, 0, stat.size, 0);
    return buffer.subarray(0, length);
  } finally {
    closeSync(fd);
  }
}

export const readPlain = (path, maxBytes) =>
  readPlainBytes(path, maxBytes)?.toString("utf8") ?? null;

function pointerReason(path) {
  let target;
  try {
    target = readPlain(path, POINTER_BYTES);
  } catch {
    return "its .git file cannot be read";
  }
  if (target === null || !target.startsWith("gitdir:")) {
    return "its .git file does not name a git folder";
  }
  const folder = target.replaceAll("\\", "/");
  if (folder.includes("/worktrees/")) {
    return "a git worktree: its exclude file belongs to the main repository";
  }
  if (folder.includes("/modules/")) {
    return "a git submodule: its git folder is outside this folder";
  }
  return "its git folder is outside this folder";
}

function describe(path) {
  const git = join(path, ".git");
  const stat = lstat(git);
  if (stat === undefined) return null;
  if (stat.isSymbolicLink()) {
    return { kind: "unsafe", reason: ".git is a link" };
  }
  if (stat.isFile()) return { kind: "pointer", reason: pointerReason(git) };
  if (!stat.isDirectory() || lstat(join(git, "HEAD")) === undefined) {
    return null;
  }
  return { kind: "repo" };
}

function inspect(name, path) {
  try {
    const found = describe(path);
    return found === null ? [] : [{ name, path, ...found }];
  } catch {
    return [{ name, path, kind: "unsafe", reason: "cannot be read" }];
  }
}

export function workspaceRepos(workspace) {
  const children = readdirSync(workspace, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .flatMap((name) => inspect(name, join(workspace, name)));
  if (children.some((repo) => repo.kind === "repo")) return children;
  return [...inspect(basename(workspace), workspace), ...children];
}
