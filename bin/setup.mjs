import { runSetup } from "../lib/setup.mjs";

process.exitCode = await runSetup({ env: process.env, log: console.log });
