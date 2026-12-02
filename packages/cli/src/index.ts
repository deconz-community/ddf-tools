#!/usr/bin/env node

import process from "node:process";
import { runCli } from "./program";

const code = await runCli(process.argv);
if (code !== 0) process.exitCode = code;
