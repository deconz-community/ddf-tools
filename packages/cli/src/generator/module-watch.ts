import type { EndpointDefinition } from "@deconz-community/api-client/store";
import { Command, Option } from "commander";
import { annotateCommand } from "../core/catalogue";
import { resolveOutputFormat, type CliContext } from "../core/context";
import { CliError, ExitCode, rethrowWithHints } from "../core/errors";
import { writeWarning } from "../core/output";
import { resolveResourceId } from "../gateway/resolve";
import type { EndpointGroup } from "./group";
import { invocation } from "./group";
import { pathKnown } from "./until";
import {
  addWatchOptions,
  clockTime,
  runWatch,
  watchSettings,
  writeLine,
  type WatchMessage,
} from "./watch";

type Item = Record<string, unknown>;

function isRecord(value: unknown): value is Item {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** What the generator knows about a module that has events. */
export interface WatchedModule {
  module: string;
  /** The `r` of its events (`lights`). */
  events: string;
  /** The singular its ids designate (`light`), for messages. */
  resource: string;
  /** Lists its resources, keyed by id. */
  list: EndpointDefinition;
  /** Whether `--device <mac>` applies (resources with a `uniqueid`). */
  device: boolean;
}

/** The keys an event carries its changes in, and where they land in the resource. */
const CHANGES: Array<{ key: string; prefix: string }> = [
  { key: "attr", prefix: "" },
  { key: "state", prefix: "state." },
  { key: "config", prefix: "config." },
];

/** The resource after a `changed` event: `attr` at the top, `state` and `config` merged in. */
function merge(resource: Item | undefined, event: Item): Item {
  const next: Item = { ...resource };
  for (const { key, prefix } of CHANGES) {
    const values = event[key];
    if (!isRecord(values)) continue;
    if (prefix) next[key] = { ...(isRecord(next[key]) ? next[key] : {}), ...values };
    else Object.assign(next, values);
  }
  return next;
}

function show(value: unknown) {
  return value === undefined ? "?" : JSON.stringify(value);
}

function valueAt(resource: Item | undefined, key: string, field: string, prefix: string) {
  if (!resource) return undefined;
  const holder = prefix ? resource[key] : resource;
  return isRecord(holder) ? holder[field] : undefined;
}

/** The `uniqueid` prefix of one physical device: its MAC address, lowercase. */
function devicePrefix(mac: string) {
  return mac.trim().toLowerCase();
}

/** `gateway <module> watch [ids…]`: a snapshot of the resources, then their events. */
export function moduleWatchCommand(
  group: EndpointGroup,
  context: CliContext,
  watched: WatchedModule,
  addGroupOptions: (command: Command) => Command,
): Command {
  const { module, events: r, resource, list } = watched;
  const support = group.watch!;
  const command = new Command("watch")
    .description(
      "Print a snapshot of the resources (the whole module without ids), then each event about them, until --timeout, --count, --until or Ctrl-C",
    )
    .argument("[ids...]", "The resources: ids, uniqueids or names");
  if (watched.device) {
    command.addOption(
      new Option(
        "--device <mac>",
        "Every resource of one physical device, by the MAC address their uniqueids start with",
      ),
    );
  }
  command.addOption(
    new Option("--merged", "After each event, print the whole resource instead of the event"),
  );
  addWatchOptions(command);
  addGroupOptions(command);
  command.addHelpText(
    "after",
    `\nExamples:\n  ddf-tools ${group.name} ${module} watch <id> --json --timeout 60s\n  ddf-tools ${group.name} ${module} watch <id> --json --until "state.on=true" --timeout 60s`,
  );
  annotateCommand(command, {
    destructive: false,
    arguments: { ids: { resource } },
  });

  command.action(async (ids: string[], _options, self: Command) => {
    await rethrowWithHints(group.hints, async () => {
      const { runtime } = context;
      const format = await resolveOutputFormat(context, self);
      const settings = watchSettings(self);
      const schemas = support.schemas?.(r) ?? [];
      for (const condition of settings.until ?? []) {
        if (schemas.length === 0 || schemas.some((schema) => pathKnown(schema, condition.path))) {
          continue;
        }
        writeWarning(
          runtime,
          `--until ${condition.source}: the ${resource} events have no field ${condition.path.join(".")}; the condition may never be met (paths are relative to the event, such as state.buttonevent).`,
        );
      }
      const merged = self.getOptionValue("merged") === true;
      const mac = self.getOptionValue("device") as string | undefined;
      const client = await group.connect(invocation(self, context));
      if (!client.events) throw new Error(`${group.name}: the client has no events.`);

      /** The last known state of each resource, by id. */
      const cache = new Map<string, Item>();
      /** The ids watched; `undefined` for the whole module. */
      let targets: Set<string> | undefined;
      const matchesDevice = (item: unknown) =>
        mac !== undefined &&
        isRecord(item) &&
        typeof item.uniqueid === "string" &&
        item.uniqueid.toLowerCase().startsWith(devicePrefix(mac));

      const nameOf = (id: string) => {
        const name = cache.get(id)?.name;
        return typeof name === "string" ? ` ${JSON.stringify(name)}` : "";
      };
      const human = (id: string, text: string) =>
        runtime.stdout.write(
          `${clockTime(runtime.now())} ${resource} ${id}${nameOf(id)} ${text}\n`,
        );

      async function connected(resync: boolean) {
        const collection = await client!.request(list, {}, { raw: false });
        const entries = Object.entries(isRecord(collection) ? collection : {}).filter(
          (entry): entry is [string, Item] => isRecord(entry[1]),
        );
        if (!resync && (ids.length > 0 || mac !== undefined)) {
          targets = new Set(
            ids.map((value) =>
              resolveResourceId(collection, value, { resource, module, exact: false }),
            ),
          );
          for (const [id, item] of entries) if (matchesDevice(item)) targets.add(id);
          if (targets.size === 0) {
            throw new CliError({
              exitCode: ExitCode.notFound,
              kind: "usage",
              code: "resource_not_found",
              message: `No ${resource} belongs to the device ${mac}.`,
              hint: `Give the MAC address its uniqueids start with; list them with \`ddf-tools ${group.name} ${module} list\`.`,
            });
          }
        }
        cache.clear();
        for (const [id, item] of entries) {
          if (targets && !targets.has(id)) continue;
          cache.set(id, item);
          if (format === "json") {
            writeLine(runtime, {
              type: "snapshot",
              r,
              id,
              resource: item,
              ...(resync ? { resync: true } : {}),
            });
          } else {
            const state = isRecord(item.state) ? ` ${JSON.stringify(item.state)}` : "";
            human(id, `${resync ? "resync" : "snapshot"}${state}`);
          }
        }
      }

      function message(received: WatchMessage): { event: unknown } | false {
        if (!received.valid) return false;
        const event = received.event;
        const id = support.subject(event, r);
        if (id === undefined) return false;
        const kind = String(event.e);
        if (event.r === r && kind === "added" && targets && matchesDevice(event[resource])) {
          targets.add(id);
        }
        if (targets && !targets.has(id)) return false;
        if (settings.kinds && !settings.kinds.has(kind)) return false;

        const before = cache.get(id);
        let after = before;
        if (event.r === r) {
          if (kind === "deleted") after = undefined;
          else if (kind === "added" && isRecord(event[resource])) after = event[resource];
          else after = merge(before, event);
          if (after) cache.set(id, after);
        }

        if (format === "json") {
          if (merged && event.r === r) {
            writeLine(runtime, { type: "resource", e: kind, r, id, resource: after ?? null });
          } else writeLine(runtime, event);
        } else {
          printHuman(id, kind, event, before);
        }
        if (kind === "deleted") cache.delete(id);
        // `--until` tests the event as received, even with `--merged`.
        return { event };
      }

      function printHuman(id: string, kind: string, event: Item, before: Item | undefined) {
        if (kind === "scene-called") {
          const scenes = Array.isArray(before?.scenes) ? (before.scenes as unknown[]) : [];
          const scene = scenes.find((entry) => isRecord(entry) && entry.id === event.scid);
          const name =
            isRecord(scene) && typeof scene.name === "string"
              ? ` ${JSON.stringify(scene.name)}`
              : "";
          human(id, `scene-called scene ${String(event.scid)}${name}`);
          return;
        }
        if (kind !== "changed") {
          human(id, kind);
          return;
        }
        let printed = false;
        for (const { key, prefix } of CHANGES) {
          const values = event[key];
          if (!isRecord(values)) continue;
          for (const [field, value] of Object.entries(values)) {
            const old = valueAt(before, key, field, prefix);
            human(id, `${prefix}${field} ${show(old)} → ${show(value)}`);
            printed = true;
          }
        }
        if (!printed) human(id, kind);
      }

      await runWatch({
        runtime,
        settings,
        hints: group.hints,
        events: (signal) => client.events!({ signal }),
        connected,
        message,
      });
    });
  });
  return command;
}
