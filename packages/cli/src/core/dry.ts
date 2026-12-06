import { Option, type Command } from "commander";
import type { ConfigFile, OutputFormat } from "./config";
import { writeWarning } from "./output";
import { REDACTED, type Redactor } from "./redact";
import { shareSecretsRead, type CliRuntime } from "./runtime";

/**
 * `--dry`: print the HTTP request a command would send, instead of sending
 * it, and stop there.
 */
export function addDryOption(command: Command): Command {
  return command.addOption(
    new Option(
      "--dry",
      "Print the HTTP request instead of sending it, then stop (secrets are redacted)",
    ),
  );
}

/** The dry run state of one `ddf-tools` run. */
export interface DryRun {
  /** `--dry` was given: no request is sent. */
  enabled: boolean;
  /**
   * The next request is the command's last one. Until a command says so, a
   * request is taken as one whose response the command needs to go on, and
   * the dry run warns that it shows only part of what would be sent.
   */
  final: boolean;
  /** The run stopped on a request: everything it writes afterwards is dropped. */
  stopped: boolean;
}

/** Thrown where the dry run stops the command. */
export class DryRunStop extends Error {
  constructor() {
    super("Dry run: stopped before the first request.");
    this.name = "DryRunStop";
  }
}

/** A request body, as the dry run shows it. */
type DryBody =
  | { json: unknown }
  | { text: string }
  | { form: Array<{ name: string; value?: string; file?: { name: string; size: number } }> }
  | { bytes: number };

interface DryRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: DryBody;
}

async function describeBody(
  request: Request,
  redact: (text: string) => string,
): Promise<DryBody | undefined> {
  if (request.body === null) return undefined;
  const type = request.headers.get("content-type") ?? "";
  if (type.startsWith("multipart/form-data")) {
    const form = await request.formData();
    return {
      form: [...form.entries()].map(([name, value]) =>
        typeof value === "string"
          ? { name, value: redact(value) }
          : { name, file: { name: value.name, size: value.size } },
      ),
    };
  }
  const bytes = new Uint8Array(await request.arrayBuffer());
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { bytes: bytes.length };
  }
  const shown = redact(text);
  try {
    return { json: JSON.parse(shown) as unknown };
  } catch {
    return { text: shown };
  }
}

async function describeRequest(request: Request, redactor: Redactor): Promise<DryRequest> {
  const headers: Record<string, string> = {};
  request.headers.forEach((value, name) => {
    headers[name] =
      name === "authorization" && !redactor.show
        ? value.replace(
            /^(\S+\s+)?.*$/,
            (_, scheme: string | undefined) => `${scheme ?? ""}${REDACTED}`,
          )
        : redactor.redact(value);
  });
  const redact = (text: string) => redactor.redact(text);
  return {
    method: request.method,
    url: redact(request.url),
    headers,
    body: await describeBody(request, redact),
  };
}

function humanBody(body: DryBody): string {
  if ("json" in body) return JSON.stringify(body.json, null, 2);
  if ("text" in body) return body.text;
  if ("bytes" in body) return `<${body.bytes} bytes of binary data>`;
  return body.form
    .map(({ name, value, file }) =>
      file ? `${name}: <file ${file.name}, ${file.size} bytes>` : `${name}: ${value}`,
    )
    .join("\n");
}

function humanRequest({ method, url, headers, body }: DryRequest): string {
  const lines = [`${method} ${url}`, ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`)];
  if (body) lines.push("", humanBody(body));
  return `${lines.join("\n")}\n`;
}

/**
 * `base` and `baseConfig` as a dry run sees them: `fetch` and `WebSocket` print
 * the request instead of sending it, and a config write prints the file it
 * would write, then the command stops (`DryRunStop`). Once stopped, the
 * command's own output is dropped and its prompts and waits fail, so a command
 * that catches the stop cannot go on.
 */
export function createDryRun(
  base: CliRuntime,
  baseConfig: ConfigFile,
  redactor: Redactor,
  format: () => OutputFormat | undefined,
) {
  const dry: DryRun = { enabled: false, final: false, stopped: false };

  function write(shown: Record<string, unknown>, human: string, complete: boolean) {
    if (format() === "json") {
      base.stdout.write(`${JSON.stringify({ dry: true, complete, ...shown }, null, 2)}\n`);
    } else {
      base.stdout.write(human);
    }
    if (!complete) {
      writeWarning(
        base,
        "dry run: this is only the first request of the command; the next ones need its response, so they are not shown.",
      );
    }
  }

  /** The first request, being printed: a request sent meanwhile waits for it, and is not shown. */
  let shown: Promise<void> | undefined;

  async function stopOn(request: Request | DryRequest): Promise<never> {
    if (!shown) {
      dry.stopped = true;
      const final = dry.final;
      shown = (async () => {
        const described =
          request instanceof Request
            ? await describeRequest(request, (await redactor.load(), redactor))
            : request;
        write({ request: described }, humanRequest(described), final);
      })();
    }
    await shown;
    throw new DryRunStop();
  }

  const runtime: CliRuntime = Object.create(base, {
    fetch: {
      value: (async (input, init) => {
        if (!dry.enabled) return base.fetch(input, init);
        return stopOn(new Request(input, init));
      }) satisfies typeof globalThis.fetch,
    },
    WebSocket: {
      // Read on use, as `base` does.
      get: () => {
        const WebSocket = base.WebSocket;
        if (!WebSocket || !dry.enabled) return WebSocket;
        return function DryWebSocket(url: string | URL) {
          const target = redactor.redact(String(url));
          // Printed at once: nothing to wait for.
          stopOn({ method: "GET", url: target, headers: { upgrade: "websocket" } }).catch(() => {});
          throw new DryRunStop();
        } as unknown as typeof globalThis.WebSocket;
      },
    },
    stdout: {
      value: { write: (chunk: string | Uint8Array) => dry.stopped || base.stdout.write(chunk) },
    },
    stderr: {
      value: { write: (chunk: string | Uint8Array) => dry.stopped || base.stderr.write(chunk) },
    },
    prompt: {
      value: (async (message, options) => {
        if (dry.stopped) throw new DryRunStop();
        return base.prompt(message, options);
      }) satisfies CliRuntime["prompt"],
    },
    sleep: {
      value: (async (ms) => {
        if (dry.stopped) throw new DryRunStop();
        return base.sleep(ms);
      }) satisfies CliRuntime["sleep"],
    },
  });
  shareSecretsRead(runtime, base);

  const config: ConfigFile = {
    path: baseConfig.path,
    read: () => baseConfig.read(),
    async update(change) {
      if (!dry.enabled) return baseConfig.update(change);
      if (!dry.stopped) {
        dry.stopped = true;
        // A config write comes last: nothing after it needs a response.
        write({ write: baseConfig.path }, `Would write ${baseConfig.path}\n`, true);
      }
      throw new DryRunStop();
    },
  };

  return { dry, runtime, config };
}
