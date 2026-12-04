import { describe, expect, it } from "vite-plus/test";
import { FAKE_API_KEY, fakeNetwork, gatewayAt, gatewaySetup } from "./gateway-support.js";
import { runCli, type CliRunOptions } from "./support.js";

const gwUrl = "http://192.0.2.10";

/** A fake gateway reached through DDF_GATEWAY_URL + DDF_GATEWAY_API_KEY, with its websocket. */
function setup() {
  const gateway = gatewayAt(gwUrl);
  const network = fakeNetwork([gateway]);
  const cli = (args: string[], options: CliRunOptions = {}) =>
    runCli(args, {
      fetch: network.fetch,
      WebSocket: gateway.plugin.WebSocket,
      ...options,
      env: { DDF_GATEWAY_URL: gwUrl, DDF_GATEWAY_API_KEY: FAKE_API_KEY, ...options.env },
    });
  /** Waits until the CLI opened a websocket (the `count`-th one) on the fake plugin. */
  async function opened(count = 1) {
    for (let attempt = 0; attempt < 2000; attempt++) {
      const socket = gateway.plugin.sockets[count - 1];
      if (socket?.readyState === 1) return socket;
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    throw new Error("The CLI never opened its websocket.");
  }
  return { gateway, cli, opened };
}

/** stdout as NDJSON. */
function lines(stdout: string) {
  return stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

const lightOn = {
  t: "event",
  e: "changed",
  r: "lights",
  id: "2",
  uniqueid: "00:17:88:00:00:00:00:02-0b",
  state: { on: true },
};

describe("gateway <module> watch", () => {
  it("prints a snapshot of the resource, then its events, as NDJSON", async () => {
    const { gateway, cli, opened } = setup();

    const running = cli(["gw", "light", "watch", "Ceiling", "--json", "--count", "1"]);
    await opened();
    gateway.plugin.emit(lightOn);
    const result = await running;

    expect(result.code, result.stderr).toBe(0);
    const [snapshot, event, ...rest] = lines(result.stdout);
    expect(snapshot).toMatchObject({
      type: "snapshot",
      r: "lights",
      id: "2",
      resource: { name: "Ceiling" },
    });
    expect(snapshot).not.toHaveProperty("resync");
    expect(event).toEqual(lightOn);
    expect(rest).toEqual([]);
  });

  it("adds watch to the light, sensor, group and alarm-system modules, not to scene", async () => {
    const { cli } = setup();

    const result = await cli(["gateway", "--help", "--json"]);

    expect(result.code, result.stderr).toBe(0);
    const tree = result.json() as {
      commands: Array<{
        name: string;
        commands?: Array<{ name: string }>;
      }>;
    };
    const watch = (module: string) =>
      tree.commands
        .find((entry) => entry.name === module)!
        .commands?.find((entry) => entry.name === "watch");
    for (const module of ["light", "sensor", "group", "alarm-system"]) {
      expect(watch(module), module).toBeDefined();
    }
    expect(watch("scene")).toBeUndefined();
    expect(tree.commands.find((entry) => entry.name === "watch")).toBeDefined();
    const options = async (module: string) => {
      const help = await cli(["gateway", module, "watch", "--help", "--json"]);
      return (help.json() as { options: Array<{ name: string }> }).options.map(
        (option) => option.name,
      );
    };
    expect(await options("light")).toContain("--device");
    expect(await options("sensor")).toContain("--device");
    expect(await options("group")).not.toContain("--device");
    expect(await options("light")).toEqual(
      expect.arrayContaining([
        "--event",
        "--merged",
        "--timeout",
        "--count",
        "--until",
        "--reconnect",
        "--websocket-url",
        "--read-only",
      ]),
    );
  });

  it("follows the whole module without ids, and ignores the other modules", async () => {
    const { gateway, cli, opened } = setup();

    const running = cli(["gw", "light", "watch", "--json", "--count", "2"]);
    await opened();
    gateway.plugin.emit({
      t: "event",
      e: "changed",
      r: "sensors",
      id: "2",
      state: { presence: true },
    });
    gateway.plugin.emit({ t: "event", e: "changed", r: "lights", id: "1", attr: { name: "Tool" } });
    gateway.plugin.emit(lightOn);
    const result = await running;

    expect(result.code, result.stderr).toBe(0);
    const output = lines(result.stdout);
    expect(output.map((line) => line.type ?? `${String(line.r)} ${String(line.id)}`)).toEqual([
      "snapshot",
      "snapshot",
      "lights 1",
      "lights 2",
    ]);
    expect(output.slice(0, 2).map((line) => line.id)).toEqual(["1", "2"]);
  });

  it("resolves several ids, and only prints their events", async () => {
    const { gateway, cli, opened } = setup();

    const running = cli(["gw", "sensor", "watch", "2", "Keypad", "--json", "--count", "1"]);
    await opened();
    gateway.plugin.emit({
      t: "event",
      e: "changed",
      r: "sensors",
      id: "1",
      state: { daylight: false },
    });
    gateway.plugin.emit({
      t: "event",
      e: "changed",
      r: "sensors",
      id: "3",
      state: { action: "arm" },
    });
    const result = await running;

    expect(result.code, result.stderr).toBe(0);
    const output = lines(result.stdout);
    expect(output.filter((line) => line.type === "snapshot").map((line) => line.id)).toEqual([
      "2",
      "3",
    ]);
    expect(output.at(-1)).toMatchObject({ r: "sensors", id: "3" });
  });

  it("exits 2 with the candidates when a name is ambiguous", async () => {
    const { cli } = setup();

    const result = await cli(["gw", "sensor", "watch", "a", "--json", "--count", "1"]);

    expect(result.code).toBe(2);
    expect(result.error().error).toMatchObject({ code: "ambiguous_name" });
    expect(result.error().error.candidates).toHaveLength(2);
  });

  it("filters the events by kind with --event", async () => {
    const { gateway, cli, opened } = setup();

    const running = cli([
      "gw",
      "light",
      "watch",
      "--json",
      "--event",
      "added,deleted",
      "--count",
      "1",
    ]);
    await opened();
    gateway.plugin.emit(lightOn);
    gateway.plugin.emit({ t: "event", e: "deleted", r: "lights", id: "1" });
    const result = await running;

    expect(result.code, result.stderr).toBe(0);
    expect(lines(result.stdout).at(-1)).toEqual({ t: "event", e: "deleted", r: "lights", id: "1" });
  });

  it("follows every resource of one device with --device", async () => {
    const { gateway, cli, opened } = setup();

    const running = cli([
      "gw",
      "sensor",
      "watch",
      "--device",
      "00:15:8D:00:00:00:00:03",
      "--json",
      "--count",
      "1",
    ]);
    await opened();
    gateway.plugin.emit({
      t: "event",
      e: "changed",
      r: "sensors",
      id: "3",
      state: { action: "arm" },
    });
    gateway.plugin.emit({
      t: "event",
      e: "changed",
      r: "sensors",
      id: "2",
      state: { presence: true },
    });
    const result = await running;

    expect(result.code, result.stderr).toBe(0);
    const output = lines(result.stdout);
    expect(output.filter((line) => line.type === "snapshot").map((line) => line.id)).toEqual(["2"]);
    expect(output.at(-1)).toMatchObject({ id: "2", state: { presence: true } });
  });

  it("prints the whole resource after each event with --merged", async () => {
    const { gateway, cli, opened } = setup();

    const running = cli(["gw", "light", "watch", "2", "--json", "--merged", "--count", "1"]);
    await opened();
    gateway.plugin.emit(lightOn);
    const result = await running;

    expect(result.code, result.stderr).toBe(0);
    expect(lines(result.stdout).at(-1)).toMatchObject({
      type: "resource",
      e: "changed",
      r: "lights",
      id: "2",
      resource: { name: "Ceiling", state: { on: true, bri: 1, reachable: true } },
    });
  });

  it("prints one line per change in human output, with the time, the name and the old value", async () => {
    const { gateway, cli, opened } = setup();

    const running = cli(["gw", "light", "watch", "2", "--count", "2"]);
    await opened();
    gateway.plugin.emit({ ...lightOn, state: { on: true, bri: 128 } });
    gateway.plugin.emit({
      t: "event",
      e: "changed",
      r: "lights",
      id: "2",
      attr: { name: "Salon" },
    });
    const result = await running;

    expect(result.code, result.stderr).toBe(0);
    expect(result.stdout.split("\n").slice(1)).toEqual([
      '12:03:41 light 2 "Ceiling" state.on false → true',
      '12:03:41 light 2 "Ceiling" state.bri 1 → 128',
      '12:03:41 light 2 "Salon" name "Ceiling" → "Salon"',
      "",
    ]);
  });

  it("shows the scenes called in a followed group", async () => {
    const { gateway, cli, opened } = setup();

    const running = cli(["gw", "group", "watch", "Living room", "--count", "1"]);
    await opened();
    gateway.plugin.emit({ t: "event", e: "scene-called", r: "scenes", gid: "1", scid: "1" });
    const result = await running;

    expect(result.code, result.stderr).toBe(0);
    expect(result.stdout.trim().split("\n").at(-1)).toBe(
      '12:03:41 group 1 "Living room" scene-called scene 1 "Evening"',
    );
  });

  it("works in read-only mode", async () => {
    const { gateway, cli, opened } = setup();

    const running = cli(["gw", "light", "watch", "2", "--json", "--read-only", "--count", "1"]);
    await opened();
    gateway.plugin.emit(lightOn);
    const result = await running;

    expect(result.code, result.stderr).toBe(0);
  });
});

describe("gateway watch", () => {
  it("prints the raw stream without a snapshot, unrecognized messages whole", async () => {
    const { gateway, cli, opened } = setup();

    const running = cli(["gw", "watch", "--json", "--count", "3"]);
    await opened();
    gateway.plugin.emit(lightOn);
    gateway.plugin.emit({ t: "event", e: "changed", r: "foo", id: "9", extra: { deep: [1] } });
    gateway.plugin.emit("not json");
    const result = await running;

    expect(result.code, result.stderr).toBe(0);
    expect(lines(result.stdout)).toEqual([
      lightOn,
      {
        type: "unvalidated",
        raw: { t: "event", e: "changed", r: "foo", id: "9", extra: { deep: [1] } },
      },
      { type: "unvalidated", raw: "not json" },
    ]);
  });

  it("prints unrecognized messages whole in human output", async () => {
    const { gateway, cli, opened } = setup();

    const running = cli(["gw", "watch", "--count", "1"]);
    await opened();
    gateway.plugin.emit({ t: "x", deep: { a: [1, 2] } });
    const result = await running;

    expect(result.code, result.stderr).toBe(0);
    expect(result.stdout).toBe('12:03:41 unvalidated {"t":"x","deep":{"a":[1,2]}}\n');
  });
});

describe("stopping a watch", () => {
  it("stops with exit code 0 at --timeout", async () => {
    const { cli, opened } = setup();
    let fire: (() => void) | undefined;

    const running = cli(["gw", "light", "watch", "2", "--json", "--timeout", "90s"], {
      onTimer: (_ms, callback) => (fire = callback),
    });
    await opened();
    fire!();
    const result = await running;

    expect(result.code, result.stderr).toBe(0);
    expect(result.timers).toEqual([90_000]);
    expect(lines(result.stdout)).toHaveLength(1);
  });

  it("refuses a malformed --timeout", async () => {
    const { cli } = setup();

    const result = await cli(["gw", "light", "watch", "--json", "--timeout", "soon"]);

    expect(result.code).toBe(2);
    expect(result.error().error.code).toBe("invalid_duration");
  });

  it("stops with exit code 0 on Ctrl-C", async () => {
    const { cli, opened } = setup();
    let interrupt: (() => void) | undefined;

    const running = cli(["gw", "watch", "--json"], { onInterrupt: (send) => (interrupt = send) });
    await opened();
    interrupt!();
    const result = await running;

    expect(result.code, result.stderr).toBe(0);
  });

  it("exits 5 with a hint when the websocket closes", async () => {
    const { gateway, cli, opened } = setup();

    const running = cli(["gw", "light", "watch", "--json"]);
    await opened();
    gateway.plugin.closeSockets();
    const result = await running;

    expect(result.code).toBe(5);
    expect(result.error().error).toMatchObject({ kind: "network", code: "websocket_closed" });
    expect(result.error().error.hint).toMatch(/again|--reconnect/);
  });

  it("exits 5 with a hint naming --websocket-url when it cannot connect", async () => {
    const { gateway, cli } = setup();
    const Refused = class extends gateway.plugin.WebSocket {
      constructor(url: string | URL) {
        super(url);
        queueMicrotask(() =>
          (this as unknown as { drop(code: number, reason: string): void }).drop(1006, ""),
        );
      }
    };

    const result = await cli(["gw", "light", "watch", "--json"], { WebSocket: Refused });

    expect(result.code).toBe(5);
    expect(result.error().error.hint).toContain("--websocket-url");
  });

  it("reconnects with --reconnect, with backoff, and prints the snapshot again marked resync", async () => {
    const { gateway, cli, opened } = setup();

    const running = cli(["gw", "light", "watch", "2", "--json", "--reconnect", "--count", "1"]);
    await opened();
    gateway.plugin.closeSockets();
    await opened(2);
    gateway.plugin.emit(lightOn);
    const result = await running;

    expect(result.code, result.stderr).toBe(0);
    expect(result.sleeps).toEqual([1000]);
    const output = lines(result.stdout);
    expect(output.map((line) => line.type ?? "event")).toEqual(["snapshot", "snapshot", "event"]);
    expect(output[1]).toMatchObject({ id: "2", resync: true });
  });

  it("doubles the wait between reconnections until a connection delivers events", async () => {
    const { gateway, cli, opened } = setup();

    const running = cli(["gw", "watch", "--json", "--reconnect", "--count", "1"]);
    await opened();
    gateway.plugin.closeSockets();
    await opened(2);
    gateway.plugin.closeSockets();
    await opened(3);
    gateway.plugin.emit(lightOn);
    const result = await running;

    expect(result.code, result.stderr).toBe(0);
    expect(result.sleeps).toEqual([1000, 2000]);
    expect(lines(result.stdout)).toEqual([{ type: "resync" }, { type: "resync" }, lightOn]);
  });
});

describe("the gateway's websocket", () => {
  it("is deduced from the gateway's URL and ports: ws:// and websocketport over http", async () => {
    const { gateway, cli, opened } = setup();

    const running = cli(["gw", "watch", "--json", "--count", "1"]);
    await opened();
    gateway.plugin.emit(lightOn);
    await running;

    expect(gateway.plugin.sockets[0]!.url).toBe("ws://192.0.2.10:443");
  });

  it("is wss:// and websocketport_wss over https", async () => {
    const secure = gatewayAt("https://192.0.2.11");
    const network = fakeNetwork([secure]);

    const running = runCli(["gw", "watch", "--json", "--count", "1"], {
      fetch: network.fetch,
      WebSocket: secure.plugin.WebSocket,
      env: { DDF_GATEWAY_URL: "https://192.0.2.11", DDF_GATEWAY_API_KEY: FAKE_API_KEY },
    });
    for (let attempt = 0; attempt < 2000 && secure.plugin.sockets[0]?.readyState !== 1; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    secure.plugin.emit(lightOn);
    await running;

    expect(secure.plugin.sockets[0]!.url).toBe("wss://192.0.2.11:8443");
  });

  it("is taken from --websocket-url, then DDF_GATEWAY_WEBSOCKET_URL", async () => {
    for (const [args, env, expected] of [
      [
        ["--websocket-url", "ws://flag:1"],
        { DDF_GATEWAY_WEBSOCKET_URL: "ws://env:2" },
        "ws://flag:1",
      ],
      [[], { DDF_GATEWAY_WEBSOCKET_URL: "ws://env:2" }, "ws://env:2"],
    ] as const) {
      const { gateway, cli, opened } = setup();
      const running = cli(["gw", "watch", "--json", "--count", "1", ...args], { env });
      await opened();
      gateway.plugin.emit(lightOn);
      expect((await running).code).toBe(0);
      expect(gateway.plugin.sockets[0]!.url).toBe(expected);
    }
  });

  it("refuses a websocket URL that is not ws:// or wss://", async () => {
    const { cli } = setup();

    const result = await cli(["gw", "watch", "--json", "--websocket-url", "http://x"]);

    expect(result.code).toBe(2);
    expect(result.error().error.code).toBe("invalid_url");
  });

  it("is saved in the profile by auth login --websocket-url, and the environment overrides it", async () => {
    const gateway = gatewayAt(gwUrl);
    const { cli, config } = await gatewaySetup(fakeNetwork([gateway]).fetch);

    const login = await cli(
      [
        "auth",
        "login",
        "--url",
        gwUrl,
        "--api-key-stdin",
        "--websocket-url",
        "wss://proxy/ws",
        "--json",
      ],
      { stdin: FAKE_API_KEY },
    );
    expect(login.code, login.stderr).toBe(0);
    expect((await config()).gateway!.profiles["phoscon-gw"]).toMatchObject({
      websocket_url: "wss://proxy/ws",
    });

    for (const [env, expected] of [
      [{}, "wss://proxy/ws"],
      [{ DDF_GATEWAY_WEBSOCKET_URL: "ws://env:2" }, "ws://env:2"],
    ] as const) {
      const running = cli(["gw", "watch", "--json", "--count", "1"], {
        WebSocket: gateway.plugin.WebSocket,
        env,
      });
      const index = gateway.plugin.sockets.length;
      for (
        let attempt = 0;
        attempt < 2000 && gateway.plugin.sockets[index]?.readyState !== 1;
        attempt++
      ) {
        await new Promise((resolve) => setTimeout(resolve, 1));
      }
      gateway.plugin.emit(lightOn);
      expect((await running).code).toBe(0);
      expect(gateway.plugin.sockets[index]!.url).toBe(expected);
    }
  });

  it("keeps the saved websocket URL when logging in again without --websocket-url", async () => {
    const gateway = gatewayAt(gwUrl);
    const { cli, config } = await gatewaySetup(fakeNetwork([gateway]).fetch);
    const login = (extra: string[]) =>
      cli(["auth", "login", "--url", gwUrl, "--api-key-stdin", "--json", ...extra], {
        stdin: FAKE_API_KEY,
      });

    await login(["--websocket-url", "ws://proxy:1"]);
    await login([]);

    expect((await config()).gateway!.profiles["phoscon-gw"]!.websocket_url).toBe("ws://proxy:1");
  });

  it("refuses auth login --websocket-url that is not ws:// or wss://", async () => {
    const gateway = gatewayAt(gwUrl);
    const { cli } = await gatewaySetup(fakeNetwork([gateway]).fetch);

    const result = await cli(
      ["auth", "login", "--url", gwUrl, "--api-key-stdin", "--websocket-url", "http://x", "--json"],
      { stdin: FAKE_API_KEY },
    );

    expect(result.code).toBe(2);
    expect(result.error().error.code).toBe("invalid_url");
  });
});

/** A `changed` event of sensor `id`. */
function sensorChanged(id: string, state: Record<string, unknown>) {
  return { t: "event", e: "changed", r: "sensors", id, state };
}

describe("watch --until", () => {
  it("stops at the first event that meets the condition, which is the last line, with exit code 0", async () => {
    const { gateway, cli, opened } = setup();

    const running = cli(["gw", "sensor", "watch", "--json", "--until", "state.presence=true"]);
    await opened();
    gateway.plugin.emit(sensorChanged("2", { presence: false }));
    gateway.plugin.emit(sensorChanged("2", { presence: true }));
    gateway.plugin.emit(sensorChanged("1", { daylight: true }));
    const result = await running;

    expect(result.code, result.stderr).toBe(0);
    const output = lines(result.stdout).filter((line) => line.type !== "snapshot");
    expect(output).toEqual([
      sensorChanged("2", { presence: false }),
      sensorChanged("2", { presence: true }),
    ]);
    expect(result.stderr).toBe("");
  });

  it("exits 7 with until-not-met when --timeout comes first", async () => {
    const { gateway, cli, opened } = setup();
    let fire: (() => void) | undefined;

    const running = cli(
      [
        "gw",
        "sensor",
        "watch",
        "2",
        "--json",
        "--until",
        "state.presence=true",
        "--timeout",
        "60s",
      ],
      { onTimer: (_ms, callback) => (fire = callback) },
    );
    await opened();
    gateway.plugin.emit(sensorChanged("2", { presence: false }));
    await new Promise((resolve) => setTimeout(resolve, 10));
    fire!();
    const result = await running;

    expect(result.code).toBe(7);
    expect(lines(result.stdout).at(-1)).toEqual(sensorChanged("2", { presence: false }));
    const { error } = result.error();
    expect(error).toMatchObject({ kind: "until-not-met", code: "until_not_met" });
    expect(error.message).toContain("state.presence=true");
    expect(error.hint).toMatch(/--timeout/);
    expect(error.hint).toMatch(/physical/);
    expect(error.hint).not.toMatch(/reconnect|lost/i);
  });

  it("exits 7 when --count comes first, counting the events printed", async () => {
    const { gateway, cli, opened } = setup();

    const running = cli([
      "gw",
      "sensor",
      "watch",
      "2",
      "--json",
      "--until",
      "state.presence=true",
      "--count",
      "2",
    ]);
    await opened();
    gateway.plugin.emit(sensorChanged("2", { presence: false }));
    gateway.plugin.emit(sensorChanged("2", { lastupdated: "x" }));
    gateway.plugin.emit(sensorChanged("2", { presence: true }));
    const result = await running;

    expect(result.code).toBe(7);
    expect(lines(result.stdout).filter((line) => line.type !== "snapshot")).toHaveLength(2);
    expect(result.error().error.kind).toBe("until-not-met");
  });

  it("counts the event that meets the condition: when --count is reached on it, --until wins", async () => {
    const { gateway, cli, opened } = setup();

    const running = cli([
      "gw",
      "sensor",
      "watch",
      "2",
      "--json",
      "--until",
      "state.presence=true",
      "--count",
      "2",
    ]);
    await opened();
    gateway.plugin.emit(sensorChanged("2", { presence: false }));
    gateway.plugin.emit(sensorChanged("2", { presence: true }));
    const result = await running;

    expect(result.code, result.stderr).toBe(0);
    expect(result.stderr).toBe("");
  });

  it("still exits 0 on Ctrl-C, and 5 when the websocket closes", async () => {
    const interrupted = setup();
    let interrupt: (() => void) | undefined;
    const running = interrupted.cli(["gw", "watch", "--json", "--until", "state.on"], {
      onInterrupt: (send) => (interrupt = send),
    });
    await interrupted.opened();
    interrupt!();
    expect((await running).code).toBe(0);

    const dropped = setup();
    const closing = dropped.cli(["gw", "watch", "--json", "--until", "state.on"]);
    await dropped.opened();
    dropped.gateway.plugin.closeSockets();
    const result = await closing;
    expect(result.code).toBe(5);
    expect(result.error().error.code).toBe("websocket_closed");
  });

  it("never tests a snapshot, initial or resync", async () => {
    const { gateway, cli, opened } = setup();

    const running = cli([
      "gw",
      "sensor",
      "watch",
      "2",
      "--json",
      "--reconnect",
      "--until",
      "type=snapshot",
      "--count",
      "1",
    ]);
    await opened();
    gateway.plugin.closeSockets();
    await opened(2);
    gateway.plugin.emit(sensorChanged("2", { presence: true }));
    const result = await running;

    expect(result.code).toBe(7);
    expect(lines(result.stdout).filter((line) => line.type === "snapshot")).toHaveLength(2);
    // `type` is no field of a sensor event: a warning comes first.
    const failure = JSON.parse(result.stderr.trim().split("\n").at(-1)!).error as Record<
      string,
      string
    >;
    expect(failure.hint).toMatch(/reconnected/);
  });

  it("tests the event as received with --merged, not the resource printed", async () => {
    const { gateway, cli, opened } = setup();
    const watch = (until: string) =>
      cli(["gw", "sensor", "watch", "2", "--json", "--merged", "--until", until, "--count", "1"]);

    const onResource = watch("resource.name");
    await opened();
    gateway.plugin.emit(sensorChanged("2", { presence: true }));
    expect((await onResource).code).toBe(7);

    const onEvent = watch("state.presence=true");
    await opened(2);
    gateway.plugin.emit(sensorChanged("2", { presence: true }));
    const result = await onEvent;
    expect(result.code, result.stderr).toBe(0);
    expect(lines(result.stdout).at(-1)).toMatchObject({ type: "resource", id: "2" });
  });

  it("does not test the events the filters leave out", async () => {
    const { gateway, cli, opened } = setup();

    const running = cli([
      "gw",
      "sensor",
      "watch",
      "2",
      "--json",
      "--event",
      "changed",
      "--until",
      "id",
      "--count",
      "1",
    ]);
    await opened();
    gateway.plugin.emit(sensorChanged("1", { daylight: true }));
    gateway.plugin.emit({ t: "event", e: "deleted", r: "sensors", id: "2" });
    gateway.plugin.emit(sensorChanged("2", { presence: true }));
    const result = await running;

    expect(result.code, result.stderr).toBe(0);
    expect(lines(result.stdout).at(-1)).toEqual(sensorChanged("2", { presence: true }));
  });

  it("stops across every resource followed, at the first that meets the condition", async () => {
    const { gateway, cli, opened } = setup();

    const running = cli(["gw", "sensor", "watch", "--json", "--until", "state.daylight=true"]);
    await opened();
    gateway.plugin.emit(sensorChanged("2", { presence: true }));
    gateway.plugin.emit(sensorChanged("1", { daylight: true }));
    const result = await running;

    expect(result.code, result.stderr).toBe(0);
    expect(lines(result.stdout).at(-1)).toMatchObject({ id: "1" });
  });

  it("ends human output on the lines of the event that met the condition", async () => {
    const { gateway, cli, opened } = setup();

    const running = cli(["gw", "light", "watch", "2", "--until", "state.bri>=100"]);
    await opened();
    gateway.plugin.emit({ ...lightOn, state: { bri: 50 } });
    gateway.plugin.emit({ ...lightOn, state: { on: true, bri: 128 } });
    const result = await running;

    expect(result.code, result.stderr).toBe(0);
    expect(result.stdout.trim().split("\n").slice(-2)).toEqual([
      '12:03:41 light 2 "Ceiling" state.on false → true',
      '12:03:41 light 2 "Ceiling" state.bri 50 → 128',
    ]);
  });

  it("tests every message of gateway watch, unrecognized ones as received", async () => {
    const { gateway, cli, opened } = setup();

    const running = cli(["gw", "watch", "--json", "--until", "extra.deep.0=1"]);
    await opened();
    gateway.plugin.emit(lightOn);
    gateway.plugin.emit({ t: "event", e: "changed", r: "foo", id: "9", extra: { deep: [1] } });
    const result = await running;

    expect(result.code, result.stderr).toBe(0);
    expect(lines(result.stdout).at(-1)).toMatchObject({ type: "unvalidated" });
  });

  it("refuses a malformed expression with exit code 2 before connecting", async () => {
    const { gateway, cli } = setup();

    for (const args of [
      ["gw", "sensor", "watch", "--json", "--until", "state.presence=true", "--until", "a!b"],
      ["gw", "watch", "--json", "--until", "=1"],
    ]) {
      const result = await cli(args);
      expect(result.code).toBe(2);
      expect(result.error().error).toMatchObject({ kind: "usage", code: "invalid_until" });
      expect(result.error().error.hint).toMatch(/path\[operator value\]/);
    }
    expect(gateway.plugin.sockets).toHaveLength(0);
  });

  it("warns on stderr about a path the module's events do not have, and still watches", async () => {
    const { gateway, cli, opened } = setup();

    const running = cli([
      "gw",
      "sensor",
      "watch",
      "2",
      "--json",
      "--until",
      "buttonevent=1002",
      "--until",
      "state.presence",
      "--until",
      "attr.name",
      "--until",
      "sensor.config.on",
      "--count",
      "1",
    ]);
    await opened();
    gateway.plugin.emit(sensorChanged("2", { presence: true }));
    const result = await running;

    expect(result.code).toBe(7);
    const warnings = result.stderr.split("\n").filter((line) => !line.startsWith("{"));
    expect(warnings.filter(Boolean)).toHaveLength(1);
    expect(warnings[0]).toContain("buttonevent");
  });

  it("does not check the paths of gateway watch", async () => {
    const { gateway, cli, opened } = setup();

    const running = cli(["gw", "watch", "--json", "--until", "anything.at.all", "--count", "1"]);
    await opened();
    gateway.plugin.emit(lightOn);
    const result = await running;

    expect(result.code).toBe(7);
    expect(result.stderr.trim().split("\n")).toHaveLength(1);
  });
});
