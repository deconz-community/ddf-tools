/**
 * Reads the REST routes of `deconz-rest-plugin` from its C++ source, by
 * parsing the dispatch conditions (`req.path.size() == 4`, `method() == "PUT"`,
 * `req.path[4] == "state"`…) rather than the comments above them, which drift.
 * It is test code: the conformance test compares these routes with the
 * client's endpoints.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface PluginRoute {
  /** The accepted methods. `PATCH` is an alias wherever `PUT` is accepted too. */
  methods: string[];
  /** The number of path segments, `api` included. */
  size: number;
  /** `size` is a minimum (`pathComponentsCount() > N`): any longer path matches. */
  longer: boolean;
  /** Required values of some segments, by index (`api` is index 0). */
  literals: Map<number, string[]>;
  /** A required value of the last segment. */
  last?: string;
  file: string;
  /** The functions the branch calls (`getLightState`), or `"501"` for a stub. */
  functions: string[];
  /** The dispatch function holding the branch (`handleLightsApi`). */
  handler: string;
  scope: Scope;
}

/**
 * Where a handler sits in `de_web_plugin.cpp · handleHttpRequest`:
 * - `module`: `/api/<key>/<module>/…`, with a valid key;
 * - `basic`: `/api/…` without a valid key;
 * - `local`: tried last, for requests from the gateway's own host.
 */
export type Scope = "module" | "basic" | "local";

/** Removes comments, keeping string literals intact. */
export function stripComments(source: string): string {
  let out = "";
  let i = 0;
  while (i < source.length) {
    const char = source[i]!;
    const next = source[i + 1];
    if (char === '"' || char === "'") {
      let j = i + 1;
      while (j < source.length && source[j] !== char) j += source[j] === "\\" ? 2 : 1;
      out += source.slice(i, j + 1);
      i = j + 1;
    } else if (char === "/" && next === "/") {
      while (i < source.length && source[i] !== "\n") i++;
    } else if (char === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      i = end === -1 ? source.length : end + 2;
    } else {
      out += char;
      i++;
    }
  }
  return out;
}

/** The index of the bracket closing the one at `open`. */
function closing(source: string, open: number): number {
  const pairs: Record<string, string> = { "(": ")", "{": "}" };
  const opener = source[open]!;
  const closer = pairs[opener]!;
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    const char = source[i];
    if (char === '"') {
      i++;
      while (i < source.length && source[i] !== '"') i += source[i] === "\\" ? 2 : 1;
    } else if (char === opener) depth++;
    else if (char === closer && --depth === 0) return i;
  }
  throw new Error(`Unbalanced ${opener} at ${open}.`);
}

/** The body of `int <name>(…) { … }`, comments removed. */
function functionBody(source: string, name: string): string | undefined {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`^int\\s+${escaped}\\s*\\(`, "m").exec(source);
  if (!match) return undefined;
  const open = source.indexOf("{", closing(source, match.index + match[0].length - 1));
  return source.slice(open + 1, closing(source, open));
}

/** The statement after an `if (…)`: a `{…}` block or a single statement. */
function statementAfter(source: string, start: number): { text: string; end: number } {
  let i = start;
  while (/\s/.test(source[i]!)) i++;
  if (source[i] === "{") {
    const end = closing(source, i);
    return { text: source.slice(i + 1, end), end: end + 1 };
  }
  if (source.startsWith("if", i)) {
    const open = source.indexOf("(", i);
    const inner = statementAfter(source, closing(source, open) + 1);
    return { text: source.slice(i, inner.end), end: inner.end };
  }
  const end = source.indexOf(";", i);
  return { text: source.slice(i, end + 1), end: end + 1 };
}

const STRING = `(?:QLatin1String\\(\\s*)?"([^"]+)"`;

function parseCondition(condition: string) {
  const size = /(?:req\.path\.size\(\)|pathComponentsCount\(\))\s*(==|>)\s*(\d+)/.exec(condition);
  const methods = new Set<string>();
  for (const match of condition.matchAll(new RegExp(`method\\(\\)\\s*==\\s*${STRING}`, "g"))) {
    methods.add(match[1]!.toUpperCase());
  }
  for (const match of condition.matchAll(/httpMethod\(\)\s*==\s*Http(\w+)/g)) {
    methods.add(match[1]!.toUpperCase());
  }
  const literals = new Map<number, string[]>();
  for (const match of condition.matchAll(
    new RegExp(`(?:req\\.path\\[(\\d+)\\]|pathAt\\((\\d+)\\))\\s*==\\s*${STRING}`, "g"),
  )) {
    literals.set(Number(match[1] ?? match[2]), [match[3]!]);
  }
  const last = new RegExp(
    `pathAt\\([^()]*pathComponentsCount\\(\\)\\s*-\\s*1\\)\\s*==\\s*${STRING}`,
  ).exec(condition)?.[1];
  return { size, methods: [...methods], literals, last };
}

/** Every route of one dispatch function. */
export function parseHandler(
  body: string,
  meta: { file: string; handler: string; scope: Scope; module?: string },
): PluginRoute[] {
  const routes: PluginRoute[] = [];
  const ifPattern = /\bif\s*\(/g;
  let match: RegExpExecArray | null;
  while ((match = ifPattern.exec(body))) {
    const open = match.index + match[0].length - 1;
    const end = closing(body, open);
    const condition = body.slice(open + 1, end);
    const parsed = parseCondition(condition);
    if (!parsed.size || parsed.methods.length === 0) continue;
    const statement = statementAfter(body, end + 1);
    ifPattern.lastIndex = statement.end;

    const functions = [
      ...new Set(
        [...statement.text.matchAll(/return\s+(?:[\w>-]+->)?(\w+)\s*\(/g)].map((m) => m[1]!),
      ),
    ];
    if (functions.length === 0 && /HttpStatusNotImplemented/.test(statement.text))
      functions.push("501");

    const literals = new Map(parsed.literals);
    if (meta.module) literals.set(2, [meta.module]);
    // `const QLatin1String op = req.hdr.pathAt(4); if (op == "disarm" || op == "arm_stay"…)`
    const variable = /QLatin1String\s+(\w+)\s*=\s*req\.hdr\.pathAt\((\d+)\)/.exec(statement.text);
    if (variable) {
      const values = [
        ...statement.text.matchAll(new RegExp(`\\b${variable[1]}\\s*==\\s*${STRING}`, "g")),
      ].map((m) => m[1]!);
      if (values.length > 0) literals.set(Number(variable[2]), values);
    }

    routes.push({
      methods: parsed.methods,
      size: Number(parsed.size[2]) + (parsed.size[1] === ">" ? 1 : 0),
      longer: parsed.size[1] === ">",
      literals,
      last: parsed.last,
      file: meta.file,
      functions,
      handler: meta.handler,
      scope: meta.scope,
    });
  }
  return routes;
}

/** The identity of a route: `GET /api/*\/lights/*`, one per method (`PATCH` dropped when `PUT` is there). */
export function routeKeys(route: PluginRoute): string[] {
  const segments: string[] = [];
  for (let index = 0; index < route.size; index++) {
    if (index === 0 && !route.literals.has(0)) {
      segments.push("api");
      continue;
    }
    segments.push(route.literals.get(index)?.join("|") ?? "*");
  }
  if (route.longer) segments.push("…");
  if (route.last) segments.push(route.last);
  const path = `/${segments.join("/")}`;
  const methods = route.methods.includes("PUT")
    ? route.methods.filter((method) => method !== "PATCH")
    : route.methods;
  return methods.map((method) => `${method} ${path}`);
}

export interface PluginDispatch {
  /** Every route, in dispatch order within each handler. */
  routes: PluginRoute[];
  /** The handlers tried for a module (`lights`), in order. */
  moduleHandlers: Map<string, string>;
}

/**
 * The routes outside the `handle…Api` functions, written in
 * `de_web_plugin.cpp · handleHttpRequest` itself.
 */
const BROKER_ROUTES: PluginRoute[] = [
  // Defined in `rest_configuration.cpp`, dispatched by the broker.
  {
    methods: ["GET"],
    size: 2,
    functions: ["getFullState"],
    scope: "module",
    file: "rest_configuration.cpp",
  },
  {
    methods: ["POST"],
    size: 2,
    literals: [[1, ["fileupload"]]],
    functions: ["fileupload"],
    scope: "basic",
  },
  {
    methods: ["GET"],
    size: 1,
    literals: [[0, ["description.xml"]]],
    functions: ["descriptionXml"],
    scope: "basic",
  },
  {
    methods: ["OPTIONS"],
    size: 1,
    literals: [[0, ["*"]]],
    functions: ["CORS preflight"],
    scope: "basic",
  },
].map((route) => ({
  longer: false,
  file: "de_web_plugin.cpp",
  handler: "handleHttpRequest",
  ...route,
  scope: route.scope as Scope,
  literals: new Map(route.literals as Array<[number, string[]]> | undefined),
}));

/** Reads every route of the plugin checked out at `pluginDir`. */
export function readPluginDispatch(pluginDir: string): PluginDispatch {
  const sources = new Map<string, string>();
  for (const file of readdirSync(pluginDir)) {
    if (file.endsWith(".cpp"))
      sources.set(file, stripComments(readFileSync(join(pluginDir, file), "utf8")));
  }
  const broker = sources.get("de_web_plugin.cpp");
  if (!broker)
    throw new Error(`${pluginDir} has no de_web_plugin.cpp: is the submodule checked out?`);

  // `else if (apiModule == QLatin1String("lights")) { ret = d->handleLightsApi(req, rsp); }`
  const moduleHandlers = new Map<string, string>();
  for (const match of broker.matchAll(
    /apiModule\s*==\s*QLatin1String\("(\w+)"\)[^{]*\{\s*ret\s*=\s*([\w>-]+?)\s*\(/g,
  )) {
    const call = match[2]!;
    const name = call.split("->").pop()!;
    moduleHandlers.set(match[1]!, call.includes("restDevices->") ? `RestDevices::${name}` : name);
  }

  const find = (name: string) => {
    for (const [file, source] of sources) {
      const body =
        functionBody(source, name) ?? functionBody(source, `DeRestPluginPrivate::${name}`);
      if (body !== undefined) return { file, body };
    }
    throw new Error(`No definition of ${name} in ${pluginDir}.`);
  };

  const routes: PluginRoute[] = [...BROKER_ROUTES];
  const add = (handler: string, scope: Scope, module?: string) => {
    const { file, body } = find(handler);
    const meta = { file, handler: handler.split("::").pop()!, scope, module };
    const parsed = parseHandler(body, meta);
    // A handler without any condition answers everything under its module (the `scenes` stub).
    if (parsed.length === 0 && module && /return\s+REQ_READY_SEND/.test(body)) {
      parsed.push({
        ...meta,
        methods: ["ANY"],
        size: 3,
        longer: true,
        literals: new Map([[2, [module]]]),
        functions: [handler.split("::").pop()!],
      });
    }
    routes.push(...parsed);
  };
  add("handleConfigBasicApi", "basic");
  add("handleConfigLocalApi", "local");
  for (const [module, handler] of moduleHandlers) add(handler, "module", module);
  return { routes, moduleHandlers };
}

/** The segments of a client endpoint's full path: `*` for a parameter or the API key. */
export function endpointSegments(path: string): string[] {
  const own = path
    .split("/")
    .filter(Boolean)
    .map((segment) => (segment.startsWith(":") ? "*" : segment));
  return path === "/api" || path.startsWith("/api/") ? own : ["api", "*", ...own];
}

function matches(route: PluginRoute, method: string, segments: string[]): boolean {
  if (!route.methods.includes(method) && !route.methods.includes("ANY")) return false;
  if (route.longer ? segments.length < route.size : segments.length !== route.size) return false;
  for (const [index, values] of route.literals) {
    const segment = segments[index];
    if (segment === undefined || segment === "*" || !values.includes(segment)) return false;
  }
  if (route.last && segments.at(-1) !== route.last) return false;
  return true;
}

/**
 * The route that serves an endpoint, following the plugin's dispatch order:
 * the module's handler for `/api/<key>/<module>/…`, the basic handler for
 * keyless paths, then the local handler.
 */
export function routeFor(
  dispatch: PluginDispatch,
  method: string,
  path: string,
): PluginRoute | undefined {
  const segments = endpointSegments(path);
  const keyed = segments[1] === "*" && !(path === "/api" || path.startsWith("/api/"));
  const candidates = dispatch.routes.filter((route) => {
    if (route.handler === "handleHttpRequest") return route.scope === (keyed ? "module" : "basic");
    if (route.scope === "local") return false;
    if (!keyed) return route.scope === "basic";
    return route.scope === "module" && route.literals.get(2)?.[0] === segments[2];
  });
  const local = dispatch.routes.filter((route) => route.scope === "local");
  return [...candidates, ...local].find((route) => matches(route, method, segments));
}

export interface CheckedEndpoint {
  /** `light.get` */
  name: string;
  method: string;
  path: string;
}

export interface ConformanceLists {
  excluded: Record<string, string>;
  pending: Record<string, string>;
}

/**
 * Compares the client's endpoints with the plugin's routes. Returns one line
 * per problem: an endpoint without a route, a route neither covered nor
 * listed, or a list entry that is stale or contradicts the coverage.
 */
export function checkConformance(
  dispatch: PluginDispatch,
  endpoints: CheckedEndpoint[],
  lists: ConformanceLists,
): string[] {
  const problems: string[] = [];
  const covered = new Map<string, string>();
  for (const endpoint of endpoints) {
    const route = routeFor(dispatch, endpoint.method, endpoint.path);
    if (!route) {
      problems.push(
        `${endpoint.name} (${endpoint.method} ${endpoint.path}) matches no plugin route.`,
      );
      continue;
    }
    const key =
      routeKeys(route).find((candidate) =>
        candidate.startsWith(`${endpoint.method === "PATCH" ? "PUT" : endpoint.method} `),
      ) ?? routeKeys(route)[0]!;
    covered.set(key, endpoint.name);
  }

  const keys = new Map<string, PluginRoute>();
  for (const route of dispatch.routes) for (const key of routeKeys(route)) keys.set(key, route);

  for (const [key, route] of keys) {
    const listed = key in lists.excluded || key in lists.pending;
    if (!covered.has(key) && !listed) {
      problems.push(
        `${key} (${route.file} · ${route.functions.join(", ")}) is neither covered by an endpoint nor listed.`,
      );
    }
    if (covered.has(key) && listed) {
      problems.push(
        `${key} is covered by ${covered.get(key)} but still listed as excluded or pending.`,
      );
    }
  }
  for (const key of [...Object.keys(lists.excluded), ...Object.keys(lists.pending)]) {
    if (!keys.has(key)) problems.push(`${key} is listed but is not a plugin route.`);
    if (key in lists.excluded && key in lists.pending) {
      problems.push(`${key} is both excluded and pending.`);
    }
  }
  return problems;
}
