import { addExcludes, excludeState } from "./exclude.mjs";
import { clean } from "./text.mjs";

const DONE = ["added", "present"];

const WORDS = {
  added: (result, named) => `added ${named} to .git/info/exclude`,
  present: () => "exclude lines in place",
  missing: (result) => `exclude lines missing: ${result.missing.join(" ")}`,
  blocked: (result, named) =>
    `exclude lines ${named} not added: ${result.reason}`,
};

export function excludeReport(repos, { write, lines }) {
  const apply = write ? addExcludes : excludeState;
  return repos.map((repo) => {
    if (repo.kind !== "repo") {
      return {
        repo,
        ok: true,
        note: `exclude lines skipped, ${repo.reason}`,
        line: `  ${clean(repo.name)}: skipped, ${repo.reason}`,
      };
    }
    const result = apply(repo.path, lines);
    const ok = DONE.includes(result.status);
    const words = WORDS[result.status](
      result,
      (result.missing ?? lines).join(" and "),
    );
    return {
      repo,
      ok,
      note: result.status === "present" ? "" : words,
      line: `  ${clean(repo.name)}: ${words}`,
    };
  });
}
