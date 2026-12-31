import { closeSync, constants, mkdirSync, openSync, writeSync } from "node:fs";
import { join } from "node:path";
import { lstat, readPlain } from "./repos.mjs";

export const MAX_EXCLUDE_BYTES = 1_048_576;

const APPEND =
  constants.O_WRONLY |
  constants.O_APPEND |
  constants.O_CREAT |
  (constants.O_NOFOLLOW ?? 0) |
  (constants.O_NONBLOCK ?? 0);

export function excludeLines(serena) {
  return serena ? [".serena/", ".codegraph/"] : [".codegraph/"];
}

const blocked = (reason) => ({ status: "blocked", reason });

function covers(line, wanted) {
  const pattern = line.replace(/[ \t\r]+$/, "").replace(/^\//, "");
  return pattern === wanted || pattern === wanted.slice(0, -1);
}

function missingFrom(text, wantedLines) {
  const lines = text.split("\n");
  return wantedLines.filter(
    (wanted) => !lines.some((line) => covers(line, wanted)),
  );
}

function state(text, wantedLines) {
  const missing = missingFrom(text, wantedLines);
  return missing.length === 0
    ? { status: "present" }
    : { status: "missing", missing, text };
}

export function excludeState(repo, lines) {
  const info = join(repo, ".git", "info");
  const file = join(info, "exclude");
  try {
    const folder = lstat(info);
    if (folder === undefined) return state("", lines);
    if (!folder.isDirectory()) return blocked(".git/info is not a real folder");
    const stat = lstat(file);
    if (stat === undefined) return state("", lines);
    if (!stat.isFile()) return blocked("the exclude file is not a plain file");
    if (stat.nlink > 1) return blocked("the exclude file has a second name");
    const text = readPlain(file, MAX_EXCLUDE_BYTES);
    if (text === null) return blocked("the exclude file is larger than 1 MiB");
    return state(text, lines);
  } catch (error) {
    return blocked(`the exclude file cannot be read (${error.code})`);
  }
}

function append(repo, { text, missing }) {
  const info = join(repo, ".git", "info");
  if (lstat(info) === undefined) mkdirSync(info);
  const gap = text === "" || text.endsWith("\n") ? "" : "\n";
  const fd = openSync(join(info, "exclude"), APPEND, 0o644);
  try {
    writeSync(fd, `${gap}${missing.join("\n")}\n`);
  } finally {
    closeSync(fd);
  }
}

export function addExcludes(repo, lines) {
  const current = excludeState(repo, lines);
  if (current.status !== "missing") return current;
  try {
    append(repo, current);
    return { status: "added", missing: current.missing };
  } catch (error) {
    return blocked(`the exclude file cannot be written (${error.code})`);
  }
}
