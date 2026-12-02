import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { serializeFixture } from "../../test/support/gateway/fixture.ts";
import { anonymizeFixture } from "./anonymize.ts";
import { recordFixtures } from "./record.ts";

export const DEFAULT_OUT = resolve(import.meta.dirname, "../../test/support/fixtures/gateway");
export const DEFAULT_EVENTS_DURATION = 180;

const USAGE = `Usage: record-fixtures --url <url> --api-key-stdin [options]

Reads a deCONZ gateway (GET requests only), anonymizes the result and writes
the fake plugin's fixture. The API key is read from stdin, never from an argument.

Options:
  --url <url>                 The gateway, such as http://192.168.1.10:80
  --api-key-stdin             Read the API key from stdin (required)
  --events-duration <s>       Seconds of websocket events to record (default ${DEFAULT_EVENTS_DURATION}, 0 to skip)
  --websocket-url <url>       Overrides the websocket URL deduced from --url and /config
  --out <dir>                 Output directory (default test/support/fixtures/gateway)
  -h, --help                  Show this help
`;

export interface CliIo {
  stdin: AsyncIterable<string | Uint8Array>;
  stdout: { write(text: string): unknown };
  stderr: { write(text: string): unknown };
  fetch?: typeof globalThis.fetch;
  WebSocket?: typeof globalThis.WebSocket;
}

async function readAll(stream: AsyncIterable<string | Uint8Array>) {
  const decoder = new TextDecoder();
  let text = "";
  for await (const chunk of stream)
    text += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
  return text + decoder.decode();
}

/** Runs the command; returns the process exit code. */
export async function main(argv: string[], io: CliIo): Promise<number> {
  const fail = (message: string, code = 2) => {
    io.stderr.write(`record-fixtures: ${message}\n`);
    return code;
  };

  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      strict: true,
      allowPositionals: false,
      options: {
        url: { type: "string" },
        "api-key-stdin": { type: "boolean" },
        "events-duration": { type: "string" },
        "websocket-url": { type: "string" },
        out: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    }));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const hint = /api-key/.test(message)
      ? " The API key is only read from stdin: use --api-key-stdin."
      : "";
    return fail(`${message.replace(/\.?$/, ".")}${hint}\n\n${USAGE}`);
  }

  if (values.help) {
    io.stdout.write(USAGE);
    return 0;
  }
  if (!values.url) return fail(`--url is required.\n\n${USAGE}`);
  if (!values["api-key-stdin"]) {
    return fail(`--api-key-stdin is required: pipe the API key on stdin.\n\n${USAGE}`);
  }
  const eventsDuration = Number(values["events-duration"] ?? DEFAULT_EVENTS_DURATION);
  if (!Number.isFinite(eventsDuration) || eventsDuration < 0) {
    return fail("--events-duration must be a number of seconds, 0 or more.");
  }
  let host: string;
  try {
    host = new URL(values.url).hostname;
  } catch {
    return fail(`--url is not a URL: ${values.url}`);
  }

  const apiKey = (await readAll(io.stdin)).trim();
  if (!apiKey) return fail("no API key on stdin.");

  const log = (line: string) => io.stderr.write(`${line}\n`);
  let fixture;
  try {
    const recorded = await recordFixtures({
      url: values.url,
      apiKey,
      eventsDuration,
      websocketUrl: values["websocket-url"],
      fetch: io.fetch,
      WebSocket: io.WebSocket,
      log,
    });
    fixture = anonymizeFixture(recorded, { apiKeys: [apiKey], hosts: [host] });
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error), 1);
  }

  const out = resolve(values.out ?? DEFAULT_OUT);
  await mkdir(out, { recursive: true });
  for (const [name, content] of Object.entries(serializeFixture(fixture))) {
    await writeFile(join(out, name), content);
  }

  const { meta } = fixture;
  log(`\nWrote ${out}`);
  log(
    `  firmware ${meta.firmware}, plugin ${meta.plugin}${meta.pluginCommit ? ` (${meta.pluginCommit})` : ""}`,
  );
  const missing = Object.keys(meta.unavailable);
  if (missing.length > 0) log(`  not available on this gateway: ${missing.join(", ")}`);
  log("  Resource names are not anonymized: check them before committing.");
  return 0;
}
