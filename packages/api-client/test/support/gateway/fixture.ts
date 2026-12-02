import { readFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * A gateway fixture: what `record-fixtures` reads on a real gateway, once
 * anonymized. It is the initial state of the fake plugin.
 *
 * On disk, a fixture is a directory holding `meta.json`, `resources.json` and
 * `events.json`.
 */
export interface GatewayFixture {
  meta: GatewayFixtureMeta;
  /** `GET /api/config` without an API key. */
  basicConfig: Record<string, unknown>;
  /**
   * The body of each `GET`, keyed by its path after `/api/<key>`, query string
   * included: `/config`, `/lights`, `/groups/1/scenes`, `/ddf/descriptors?next=2`…
   */
  resources: Record<string, unknown>;
  /** Websocket events, in the order they arrived. */
  events: RecordedEvent[];
}

export interface GatewayFixtureMeta {
  /** The Zigbee firmware version (`fwversion` of `/config`). */
  firmware: string | null;
  /** The plugin version (`swversion` of `/config`). */
  plugin: string | null;
  /** The plugin commit (`swcommit` of `/config`), when the gateway reports it. */
  pluginCommit: string | null;
  apiversion: string | null;
  /** The `Accept` header every read was sent with: the fixture holds this API version's view. */
  accept: string;
  recordedAt: string;
  /** How long websocket events were recorded, in seconds. */
  eventsDuration: number;
  /** Paths that did not answer 200, with their status: absent on this gateway. */
  unavailable: Record<string, number>;
}

export interface RecordedEvent {
  /** Milliseconds since the websocket capture started. */
  at: number;
  /** The parsed message, or the raw text when it is not JSON. */
  message: unknown;
}

export const FIXTURE_FILES = {
  meta: "meta.json",
  resources: "resources.json",
  events: "events.json",
} as const;

/** Reads a fixture directory written by `record-fixtures`. */
export async function loadFixture(directory: string): Promise<GatewayFixture> {
  const read = async (name: string) => JSON.parse(await readFile(join(directory, name), "utf8"));
  const [meta, { basicConfig, resources }, events] = await Promise.all([
    read(FIXTURE_FILES.meta),
    read(FIXTURE_FILES.resources),
    read(FIXTURE_FILES.events),
  ]);
  return { meta, basicConfig, resources, events };
}

/** The files of a fixture directory, as written by `record-fixtures`. */
export function serializeFixture(fixture: GatewayFixture): Record<string, string> {
  const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
  return {
    [FIXTURE_FILES.meta]: json(fixture.meta),
    [FIXTURE_FILES.resources]: json({
      basicConfig: fixture.basicConfig,
      resources: fixture.resources,
    }),
    [FIXTURE_FILES.events]: json(fixture.events),
  };
}
