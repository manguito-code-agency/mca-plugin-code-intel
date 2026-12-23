import { readPlain } from "./repos.mjs";

const CONFIG_BYTES = 65_536;
export const WITH_SERENA = "codegraph-and-serena";
const TOOLS = ["codegraph", WITH_SERENA];

function workspaceTools(env) {
  try {
    const { tools } = JSON.parse(env.MCA_PLUGIN_CHOICES);
    return TOOLS.includes(tools) ? tools : undefined;
  } catch {
    return undefined;
  }
}

function choices(file) {
  if (!file) return {};
  try {
    const parsed = JSON.parse(readPlain(file, CONFIG_BYTES));
    return { tools: parsed?.tools };
  } catch {
    return {};
  }
}

export function kitContext(env) {
  const chosen = workspaceTools(env) ?? choices(env.MCA_PLUGIN_CONFIG).tools;
  const tools = chosen === WITH_SERENA ? WITH_SERENA : "codegraph";
  return {
    workspace: env.MCA_WORKSPACE ? env.MCA_WORKSPACE : null,
    choices: { tools },
    serena: tools === WITH_SERENA,
  };
}

export function hookReply(message) {
  return `${JSON.stringify({ systemMessage: message })}\n`;
}
