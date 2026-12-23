import { runHook } from "../lib/hook.mjs";

process.stdin.resume();
process.stdout.write(runHook(process.env));
