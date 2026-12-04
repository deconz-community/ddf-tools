import type { GatewayClient } from "@deconz-community/api-client/gateway";
import { Command } from "commander";
import { annotateCommand } from "../core/catalogue";
import { resolveOutputFormat, type CliContext } from "../core/context";
import { rethrowWithHints, type ErrorHints } from "../core/errors";
import {
  addWatchOptions,
  clockTime,
  runWatch,
  watchSettings,
  writeLine,
  type WatchMessage,
} from "../generator/watch";

function fields(event: Record<string, unknown>): string[] {
  const words: string[] = [];
  for (const [key, prefix] of [
    ["attr", ""],
    ["state", "state."],
    ["config", "config."],
  ] as const) {
    const values = event[key];
    if (typeof values !== "object" || values === null) continue;
    for (const [field, value] of Object.entries(values)) {
      words.push(`${prefix}${field} ${JSON.stringify(value)}`);
    }
  }
  return words;
}

/** One message as `gateway watch` prints it in `human`. */
function humanLine(message: WatchMessage): string {
  if (!message.valid) {
    return `unvalidated ${typeof message.raw === "string" ? message.raw : JSON.stringify(message.raw)}`;
  }
  const event = message.event;
  if (event.e === "scene-called") {
    return `scenes scene-called group ${String(event.gid)} scene ${String(event.scid)}`;
  }
  return [String(event.r), String(event.id), String(event.e), ...fields(event)].join(" ");
}

/**
 * `gateway watch`: the raw event stream of the whole gateway, without a
 * snapshot, messages the client does not recognize included.
 */
export function gatewayWatchCommand(
  context: CliContext,
  options: { connect(command: Command): Promise<GatewayClient>; hints: ErrorHints },
): Command {
  const command = new Command("watch").description(
    "Print every event of the gateway as it arrives, unrecognized messages included, without a snapshot, until --timeout, --count, --until or Ctrl-C",
  );
  addWatchOptions(command);
  command.addHelpText(
    "after",
    '\nExamples:\n  ddf-tools gateway watch --json --timeout 60s\n  ddf-tools gateway watch --json --until "r=sensors" --until "state.buttonevent=1002|2002" --timeout 60s',
  );
  annotateCommand(command, { destructive: false });

  command.action(async (_options, self: Command) => {
    await rethrowWithHints(options.hints, async () => {
      const { runtime } = context;
      const format = await resolveOutputFormat(context, self);
      const settings = watchSettings(self);
      const client = await options.connect(self);
      await runWatch({
        runtime,
        settings,
        hints: options.hints,
        events: (signal) => client.events({ signal }) as AsyncIterable<WatchMessage>,
        connected: async (resync) => {
          if (!resync) return;
          if (format === "json") writeLine(runtime, { type: "resync" });
          else runtime.stdout.write(`${clockTime(runtime.now())} resync\n`);
        },
        message: (message) => {
          if (settings.kinds) {
            if (!message.valid || !settings.kinds.has(String(message.event.e))) return false;
          }
          if (format === "json") {
            writeLine(
              runtime,
              message.valid ? message.event : { type: "unvalidated", raw: message.raw },
            );
          } else runtime.stdout.write(`${clockTime(runtime.now())} ${humanLine(message)}\n`);
          // `--until` tests the message as received, unrecognized ones included.
          return { event: message.valid ? message.event : message.raw };
        },
      });
    });
  });
  return command;
}
