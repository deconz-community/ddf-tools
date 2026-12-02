// Records the fake plugin's fixture on a real gateway. See the package README.
import { main } from "./record-fixtures/cli.ts";

process.exitCode = await main(process.argv.slice(2), {
  stdin: process.stdin,
  stdout: process.stdout,
  stderr: process.stderr,
});
