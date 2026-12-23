import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export function temporaryFolder(t) {
  const folder = mkdtempSync(join(tmpdir(), "code-intel-test-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

export function write(root, path, content = "") {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  return file;
}

export function fakeRepo(root, name, exclude) {
  write(root, `${name}/.git/HEAD`, "ref: refs/heads/main\n");
  if (exclude !== undefined) {
    write(root, `${name}/.git/info/exclude`, exclude);
  }
  return join(root, name);
}

export function serenaChoice(t) {
  const file = write(
    temporaryFolder(t),
    "code-intel.json",
    JSON.stringify({ tools: "codegraph-and-serena" }),
  );
  return { MCA_PLUGIN_CONFIG: file };
}
