import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const SETTING = "trusted_project_path_patterns";
const SETTING_LINE = new RegExp(`^["']?${SETTING}["']?[ \\t]*:(.*)$`);
const CONTINUES = /^([\s\]["'-]|#|$)/;
const COMMENT = /(^|\s)#.*$/;
const MAX_BYTES = 1_048_576;

function configFile(env) {
  const own = env.SERENA_HOME?.trim();
  const home = env.HOME ?? env.USERPROFILE ?? homedir();
  return join(own || join(home, ".serena"), "serena_config.yml");
}

function values(text) {
  const lines = text.split(/\r?\n/);
  return lines.flatMap((line, at) => {
    const found = SETTING_LINE.exec(line);
    if (found === null) return [];
    const rest = lines.slice(at + 1);
    const end = rest.findIndex((next) => !CONTINUES.test(next));
    const block = [found[1], ...rest.slice(0, end === -1 ? rest.length : end)];
    return [block.map((part) => part.replace(COMMENT, "")).join(" ")];
  });
}

function problem(file) {
  const stat = statSync(file, { throwIfNoEntry: false });
  if (stat === undefined) return null;
  if (!stat.isFile() || stat.size > MAX_BYTES) return "could not be checked";
  const found = values(readFileSync(file, "utf8"));
  if (found.length === 0) {
    return `has no ${SETTING}, so Serena trusts every repo`;
  }
  return found.some((value) => value.includes("**"))
    ? `has a ** pattern in ${SETTING}, so Serena trusts every repo it covers`
    : null;
}

export function trustWarning(env) {
  let found;
  try {
    found = problem(configFile(env));
  } catch {
    found = "could not be checked";
  }
  return found === null
    ? null
    : `WARNING: your Serena settings file (serena_config.yml) ${found}. A trusted repo can run its own commands when opened. Set ${SETTING}: [] or list only your own folders.`;
}
