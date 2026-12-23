import { addExcludes, excludeState } from "./exclude.mjs";
import { clean } from "./text.mjs";

const WORDS = {
  added: () => "exclude lines added",
  present: () => "exclude lines in place",
  missing: (result) => `exclude lines missing: ${result.missing.join(" ")}`,
  blocked: (result) => `exclude lines not added: ${result.reason}`,
};

export function excludeReport(repos, { write, lines }) {
  const apply = write ? addExcludes : excludeState;
  return repos.map((repo) => {
    if (repo.kind !== "repo") {
      return {
        repo,
        ok: true,
        line: `  ${clean(repo.name)}: skipped, ${repo.reason}`,
      };
    }
    const result = apply(repo.path, lines);
    return {
      repo,
      ok: result.status === "added" || result.status === "present",
      line: `  ${clean(repo.name)}: ${WORDS[result.status](result)}`,
    };
  });
}
