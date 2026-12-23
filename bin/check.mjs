import { runCheck } from "../lib/check.mjs";

process.exitCode = runCheck({ env: process.env, log: console.log });
