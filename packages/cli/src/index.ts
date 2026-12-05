#!/usr/bin/env node

import process from "node:process";
import { runCli } from "./program";

// A reader that stops early (`ddf-tools --help | head`) closes stdout: nothing
// more can be shown, so stop quietly instead of crashing on the write.
process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code !== "EPIPE") throw error;
  process.exit(Number(process.exitCode ?? 0));
});

const code = await runCli(process.argv);
if (code !== 0) process.exitCode = code;
