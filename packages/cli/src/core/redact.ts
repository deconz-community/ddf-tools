import { Option, type Command } from "commander";
import type { ConfigFile } from "./config";
import { isRecord } from "./record";
import { secretsRead, shareSecretsRead, type CliRuntime } from "./runtime";

export const REDACTED = "<redacted>";

/**
 * `--show-secrets`: print secrets instead of redacting them. A command that
 * already declares it (to print the secret fields of a response) keeps its own.
 */
export function addShowSecretsOption(command: Command): Command {
  if (command.options.some((option) => option.long === "--show-secrets")) return command;
  return command.addOption(new Option("--show-secrets", "Print secrets instead of redacting them"));
}

/** The string values of keys such as `apiKey` or `token`, anywhere in `value`. */
function secretValuesIn(value: unknown, found: string[] = []): string[] {
  if (Array.isArray(value)) for (const item of value) secretValuesIn(item, found);
  else if (isRecord(value)) {
    for (const [key, item] of Object.entries(value)) {
      if (typeof item === "string" && /api.?key|token|password|secret/i.test(key)) found.push(item);
      else secretValuesIn(item, found);
    }
  }
  return found;
}

/** Replaces the secrets of one run with `<redacted>` in what the CLI prints. */
export interface Redactor {
  /** `--show-secrets`: nothing is redacted. */
  show: boolean;
  /** Learns the secrets of the environment and of the saved config. */
  load(): Promise<void>;
  redact(text: string): string;
}

/**
 * The redactor of one run: it knows the secrets of the environment, of the
 * saved config once loaded, and those `runtime` read on stdin or prompted.
 */
export function createRedactor(runtime: CliRuntime, config: ConfigFile): Redactor {
  const known = new Set<string>();
  let loading: Promise<void> | undefined;
  const redactor: Redactor = {
    show: false,
    load() {
      return (loading ??= (async () => {
        const { env } = runtime;
        const saved = await config.read().then(secretValuesIn, () => []);
        for (const value of [env.DDF_GATEWAY_API_KEY, env.DDF_STORE_TOKEN, ...saved]) {
          if (value) known.add(value);
        }
      })());
    },
    redact(text) {
      if (redactor.show) return text;
      // The longest first, so a secret that contains another is redacted whole.
      // Short values would redact ordinary words.
      const secrets = [...known, ...secretsRead(runtime)]
        .filter((secret) => secret.length >= 4)
        .sort((a, b) => b.length - a.length);
      let result = text;
      for (const secret of secrets) {
        result = result.replaceAll(secret, REDACTED);
        // In a URL, a secret may be percent-encoded.
        const encoded = encodeURIComponent(secret);
        if (encoded !== secret) result = result.replaceAll(encoded, REDACTED);
      }
      return result;
    },
  };
  return redactor;
}

/**
 * `base` with its secrets redacted from stderr (errors and warnings), and the
 * answers to secret prompts remembered as secrets.
 */
export function redactingRuntime(base: CliRuntime, redactor: Redactor): CliRuntime {
  const runtime: CliRuntime = Object.create(base, {
    stderr: {
      value: {
        write: (chunk: string | Uint8Array) =>
          base.stderr.write(typeof chunk === "string" ? redactor.redact(chunk) : chunk),
      },
    },
    prompt: {
      value: (async (message, options) => {
        const answer = await base.prompt(message, options);
        if (options?.secret) secretsRead(runtime).add(answer);
        return answer;
      }) satisfies CliRuntime["prompt"],
    },
  });
  shareSecretsRead(runtime, base);
  return runtime;
}
