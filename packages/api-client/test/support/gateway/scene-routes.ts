/**
 * Route-specific behaviour of the fake plugin for the `scene` module and the
 * light memberships, checked against `lib/deconz-rest-plugin` at `c12ae714`
 * (`rest_groups.cpp`, `rest_lights.cpp`).
 *
 * A scene is stored twice, as the plugin answers it: its entry in
 * `/groups/<gid>/scenes` (`getAllScenes`) and its own `/groups/<gid>/scenes/<sid>`
 * (`getSceneAttributes`); the group's `scenes` list follows both.
 */
import { deconzError, ERR, type FakePlugin, type FakeRoute } from "./fake-plugin.ts";

const ERR_DUPLICATE_EXIST = 100;

type Item = Record<string, unknown>;
interface LightState extends Item {
  id: string;
}
interface Scene {
  name: string;
  lights: LightState[];
  state: number;
}
interface Summary {
  name: string;
  lights: string[];
  transitiontime: number;
}

const isObject = (value: unknown): value is Item =>
  typeof value === "object" && value !== null && !Array.isArray(value);

async function readJson(request: Request): Promise<unknown> {
  try {
    return JSON.parse(await request.text());
  } catch {
    return undefined;
  }
}

const success = (value: unknown) => ({ success: value });

function error(plugin: FakePlugin, status: number, type: number, address: string, text: string) {
  return plugin.json([deconzError(type, address, text)], status);
}

function notAvailable(plugin: FakePlugin, address: string) {
  return error(
    plugin,
    404,
    ERR.RESOURCE_NOT_AVAILABLE,
    address,
    `resource, ${address}, not available`,
  );
}

function invalidJson(plugin: FakePlugin, address: string) {
  return error(plugin, 400, ERR.INVALID_JSON, address, "body contains invalid JSON");
}

/** The scenes of a group: read and written through the fake plugin's store. */
function scenesOf(plugin: FakePlugin, gid: string) {
  const group = plugin.get(`/groups/${gid}`);
  if (!isObject(group)) return undefined;
  const path = `/groups/${gid}/scenes`;
  const summaries = (): Record<string, Summary> => {
    const stored = plugin.get(path);
    if (isObject(stored)) return stored as Record<string, Summary>;
    plugin.set(path, {});
    return plugin.get(path) as Record<string, Summary>;
  };
  const syncGroup = () => {
    group.scenes = Object.entries(summaries()).map(([id, { name }]) => ({ id, name }));
  };
  return {
    group,
    ids: () => Object.keys(summaries()),
    has: (sid: string) => Object.hasOwn(summaries(), sid),
    transitiontime: (sid: string) => summaries()[sid]?.transitiontime ?? 10,
    get(sid: string): Scene | undefined {
      if (!Object.hasOwn(summaries(), sid)) return undefined;
      const scene = plugin.get(`${path}/${sid}`);
      // Without its own body, the path resolves to the list entry, which has no `state`.
      if (isObject(scene) && "state" in scene) {
        return scene as unknown as Scene;
      }
      // A fixture without the scene's own body: rebuilt from its list entry.
      const { name, lights, transitiontime } = summaries()[sid]!;
      const rebuilt = { name, lights: lights.map((id) => ({ id, transitiontime })), state: 0 };
      plugin.set(`${path}/${sid}`, rebuilt);
      return rebuilt as Scene;
    },
    save(sid: string, scene: Scene, transitiontime: number) {
      plugin.set(`${path}/${sid}`, scene);
      summaries()[sid] = {
        name: scene.name,
        lights: scene.lights.map((light) => light.id),
        transitiontime,
      };
      syncGroup();
    },
    remove(sid: string) {
      plugin.set(`${path}/${sid}`, undefined);
      delete summaries()[sid];
      syncGroup();
    },
  };
}

/** A light's current state, as `createScene` and `storeScene` save it. */
function lightState(plugin: FakePlugin, id: string, transitiontime: number): LightState {
  const state = plugin.get(`/lights/${id}/state`);
  const current = isObject(state) ? state : {};
  const saved: LightState = {
    id,
    on: current.on === true,
    bri: Math.min(typeof current.bri === "number" ? current.bri : 0, 254),
  };
  const colormode = current.colormode;
  if (colormode === "ct" && typeof current.ct === "number") saved.ct = current.ct;
  if ((colormode === "xy" || colormode === "hs") && Array.isArray(current.xy)) {
    [saved.x, saved.y] = current.xy as [number, number];
  }
  if (typeof colormode === "string") saved.colormode = colormode;
  saved.transitiontime = transitiontime;
  return saved;
}

/**
 * `removeAllScenes`, `removeAllGroups`: takes a light out of the scenes of the
 * groups it belongs to and, for `groups`, out of the groups too.
 */
function membershipRoute(collection: "scenes" | "groups"): FakeRoute {
  return {
    method: "DELETE",
    path: `/lights/:id/${collection}`,
    handle({ params: { id }, plugin }) {
      if (!isObject(plugin.get(`/lights/${id}`))) return notAvailable(plugin, `/lights/${id}`);
      for (const gid of Object.keys(plugin.get("/groups") as Item)) {
        const scenes = scenesOf(plugin, gid)!;
        const lights = scenes.group.lights;
        if (!Array.isArray(lights) || !lights.includes(id)) continue;
        for (const sid of scenes.ids()) {
          const scene = scenes.get(sid)!;
          scene.lights = scene.lights.filter((light) => light.id !== id);
          scenes.save(sid, scene, scenes.transitiontime(sid));
        }
        if (collection === "groups") scenes.group.lights = lights.filter((lid) => lid !== id);
      }
      return plugin.json([success({ id })]);
    },
  };
}

/** The authenticated routes of the `scene` module and the light memberships. */
export function sceneRoutes(): FakeRoute[] {
  return [
    membershipRoute("scenes"),
    membershipRoute("groups"),
    {
      method: "POST",
      path: "/groups/:gid/scenes",
      async handle({ request, params: { gid }, plugin }) {
        const body = await readJson(request);
        if (!isObject(body) || Object.keys(body).length === 0) {
          return invalidJson(plugin, `/groups/${gid}`);
        }
        const scenes = scenesOf(plugin, gid!);
        if (!scenes) return notAvailable(plugin, `/groups/${gid}`);
        const address = `/groups/${gid}/scenes`;
        const ids = scenes.ids();
        if (typeof body.name === "string" && ids.some((id) => scenes.get(id)?.name === body.name)) {
          return error(
            plugin,
            400,
            ERR_DUPLICATE_EXIST,
            address,
            `resource, ${address}/${body.name}, already exists`,
          );
        }
        let sid = body.id === undefined ? 1 : Number(body.id);
        if (body.id !== undefined && scenes.has(String(sid))) {
          return error(
            plugin,
            400,
            ERR_DUPLICATE_EXIST,
            address,
            `resource, ${address}/${sid}, already exists`,
          );
        }
        while (scenes.has(String(sid))) sid++;
        const id = String(sid);
        const lights = (scenes.group.lights as string[] | undefined) ?? [];
        scenes.save(
          id,
          {
            name: typeof body.name === "string" ? body.name : `Scene ${id}`,
            lights: lights.map((lid) => lightState(plugin, lid, 10)),
            state: 0,
          },
          10,
        );
        return plugin.json([success({ id })]);
      },
    },
    {
      method: "PUT",
      path: "/groups/:gid/scenes/:sid",
      async handle({ request, params: { gid, sid }, plugin }) {
        const address = `/groups/${gid}/scenes/${sid}`;
        const body = await readJson(request);
        if (!isObject(body) || Object.keys(body).length === 0) return invalidJson(plugin, address);
        const scenes = scenesOf(plugin, gid!);
        if (!scenes) return notAvailable(plugin, address);
        const scene = scenes.get(sid!);
        // An unknown scene, or a body without `name`, answers an empty list.
        if (!scene || typeof body.name !== "string") return plugin.json([]);
        scene.name = body.name.trim();
        scenes.save(sid!, scene, scenes.transitiontime(sid!));
        return plugin.json([success({ [`${address}/name`]: scene.name })]);
      },
    },
    {
      method: "PUT",
      path: "/groups/:gid/scenes/:sid/store",
      async handle({ request, params: { gid, sid }, plugin }) {
        const address = `/groups/${gid}/scenes/${sid}`;
        const scenes = scenesOf(plugin, gid!);
        if (!scenes) return notAvailable(plugin, address);
        // An empty body is not valid JSON to the plugin (`Json::parse`).
        const body = await readJson(request);
        if (body === undefined) return invalidJson(plugin, address);
        const scene = scenes.get(sid!);
        if (!scene) return notAvailable(plugin, address);
        const transitiontime =
          isObject(body) && typeof body.transitiontime === "number" ? body.transitiontime : 10;
        // The group's lights take their current state; other lights of the scene stay.
        const groupLights = (scenes.group.lights as string[] | undefined) ?? [];
        const kept = scene.lights.filter((light) => !groupLights.includes(light.id));
        scene.lights = [
          ...kept,
          ...groupLights.map((lid) => lightState(plugin, lid, transitiontime)),
        ];
        scenes.save(sid!, scene, transitiontime);
        return plugin.json([success({ id: sid })]);
      },
    },
    {
      method: "PUT",
      path: "/groups/:gid/scenes/:sid/recall",
      handle({ params: { gid, sid }, plugin }) {
        const address = `/groups/${gid}/scenes/${sid}`;
        const scene = scenesOf(plugin, gid!)?.get(sid!);
        if (!scene) return notAvailable(plugin, address);
        for (const { id, transitiontime: _, x, y, ...saved } of scene.lights) {
          const state = plugin.get(`/lights/${id}/state`);
          if (!isObject(state)) continue;
          Object.assign(state, saved, x === undefined ? {} : { xy: [x, y] });
        }
        // Sent when the gateway sees the recall (`handleSceneClusterIndication`).
        plugin.emit({ t: "event", e: "scene-called", r: "scenes", gid, scid: sid });
        return plugin.json([success({ id: sid })]);
      },
    },
    {
      method: "PUT",
      path: "/groups/:gid/scenes/:sid/lights/:lid/state",
      async handle({ request, params: { gid, sid, lid }, plugin }) {
        const address = `/groups/${gid}/scenes/${sid}/lights/${lid}/state`;
        const body = await readJson(request);
        if (!isObject(body) || Object.keys(body).length === 0) return invalidJson(plugin, address);
        const scenes = scenesOf(plugin, gid!);
        if (!scenes) return notAvailable(plugin, address);
        if (!isObject(plugin.get(`/lights/${lid}`))) return notAvailable(plugin, address);
        const scene = scenes.get(sid!);
        if (!scene) return notAvailable(plugin, address);
        const saved = scene.lights.find((light) => light.id === lid);
        if (!saved) {
          return error(
            plugin,
            400,
            ERR.RESOURCE_NOT_AVAILABLE,
            address,
            `Light ${lid} is not available in scene.`,
          );
        }
        if (typeof body.on === "boolean") saved.on = body.on;
        if (typeof body.bri === "number") saved.bri = body.bri;
        if (typeof body.transitiontime === "number") saved.transitiontime = body.transitiontime;
        if (Array.isArray(body.xy)) {
          [saved.x, saved.y] = body.xy as [number, number];
          saved.colormode = "xy";
        } else if (typeof body.ct === "number") {
          saved.ct = body.ct;
          saved.colormode = "ct";
        }
        scenes.save(sid!, scene, scenes.transitiontime(sid!));
        return plugin.json([success({ id: sid })]);
      },
    },
    {
      method: "DELETE",
      path: "/groups/:gid/scenes/:sid",
      handle({ params: { gid, sid }, plugin }) {
        const address = `/groups/${gid}/scenes/${sid}`;
        const scenes = scenesOf(plugin, gid!);
        if (!scenes?.has(sid!)) return notAvailable(plugin, address);
        scenes.remove(sid!);
        return plugin.json([success({ id: sid })]);
      },
    },
  ];
}
