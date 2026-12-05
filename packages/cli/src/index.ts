#!/usr/bin/env node

import module from "node:module";

// Node keeps the compiled code of the CLI on disk and reuses it on the next
// runs. It only covers what is loaded after this call: the CLI itself is
// imported below, in its own chunk, for that reason.
module.enableCompileCache?.();

await import("./main");
