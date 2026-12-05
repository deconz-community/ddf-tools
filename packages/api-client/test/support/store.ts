import { afterEach } from "vite-plus/test";
import { createApp } from "../../../../apps/store/src/http/app.js";
import { createTestStore } from "../../../../apps/store/test/support.js";

export const storeUrl = "http://store.test";
export const toolboxOrigin = "https://toolbox.example";

const opened: Array<ReturnType<typeof createTestStore>> = [];

afterEach(() => {
  for (const store of opened.splice(0)) store.client.close();
});

/** An in-memory store app, closed after each test. */
export function inMemoryStore(options: Parameters<typeof createApp>[1] = {}) {
  const store = createTestStore();
  opened.push(store);
  const app = createApp(store.database, { allowedOrigins: [toolboxOrigin], ...options });
  const fetch = (async (input, init) =>
    app.fetch(new Request(input, init))) as typeof globalThis.fetch;
  return { ...store, app, fetch };
}

/**
 * A fetch that behaves like the toolbox in a browser: it sends the allowed
 * `Origin` and keeps the session cookie between calls.
 */
export function browserFetch(app: { fetch(request: Request): Response | Promise<Response> }) {
  let cookie = "";
  return (async (input, init) => {
    const request = new Request(input, init);
    request.headers.set("Origin", toolboxOrigin);
    if (cookie && init?.credentials !== "omit") request.headers.set("Cookie", cookie);
    const response = await app.fetch(request);
    const setCookie = response.headers.get("set-cookie");
    if (setCookie) cookie = setCookie.split(";")[0] ?? "";
    return response;
  }) as typeof globalThis.fetch;
}

/** A fetch that records every request and answers with `respond`. */
export function recordingFetch(respond: (request: Request) => Response | Promise<Response>): {
  requests: Request[];
  fetch: typeof globalThis.fetch;
} {
  const requests: Request[] = [];
  const fetch = (async (input, init) => {
    const request = new Request(input, init);
    requests.push(request);
    return await respond(request);
  }) as typeof globalThis.fetch;
  return { requests, fetch };
}
