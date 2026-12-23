import { addExcludes, excludeLines } from "./exclude.mjs";
import { hookReply, kitContext } from "./kit.mjs";
import { workspaceRepos } from "./repos.mjs";
import { nameList } from "./text.mjs";

export function runHook(env) {
  const { workspace, serena } = kitContext(env);
  if (workspace === null) return "";
  try {
    const lines = excludeLines(serena);
    const added = workspaceRepos(workspace)
      .filter((repo) => repo.kind === "repo")
      .filter((repo) => addExcludes(repo.path, lines).status === "added")
      .map((repo) => repo.name);
    if (added.length === 0) return "";
    return hookReply(
      `code-intel: added ${lines.join(" and ")} to .git/info/exclude in ${nameList(added)}`,
    );
  } catch {
    return "";
  }
}
