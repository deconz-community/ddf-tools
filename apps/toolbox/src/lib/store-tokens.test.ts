import { describe, expect, it } from "vite-plus/test";
import { createToolboxStoreClient, type StoreToken } from "./store-api";
import { createTokenManager } from "./store-tokens";

/** A fake `/v1/me/tokens` behind a real store client, as a browser session would see it. */
function fakeTokenStore() {
  const tokens: StoreToken[] = [];
  const requests: Request[] = [];
  const fetchImpl = (async (input, init) => {
    const request = new Request(input, init);
    requests.push(request);
    const { pathname } = new URL(request.url);
    if (request.method === "GET" && pathname === "/v1/me/tokens")
      return Response.json({ items: tokens.map((token) => ({ ...token })) });
    if (request.method === "POST" && pathname === "/v1/me/tokens") {
      const { name } = (await request.json()) as { name: string };
      const token: StoreToken = {
        id: `id-${tokens.length + 1}`,
        name,
        prefix: "ddf_abcd",
        date_created: "2026-01-01T00:00:00.000Z",
        last_used: null,
        revoked: false,
      };
      tokens.push(token);
      return Response.json({ ...token, secret: `ddf_secret-${tokens.length}` }, { status: 201 });
    }
    const revoked = /^\/v1\/me\/tokens\/([^/]+)$/.exec(pathname);
    if (request.method === "DELETE" && revoked) {
      const token = tokens.find((item) => item.id === decodeURIComponent(revoked[1]!));
      if (!token)
        return Response.json(
          { error: { code: "token_not_found", message: "Token not found." } },
          { status: 404 },
        );
      token.revoked = true;
      return new Response(null, { status: 204 });
    }
    return new Response("unexpected", { status: 500 });
  }) as typeof fetch;
  return { requests, client: createToolboxStoreClient("https://store.test", fetchImpl) };
}

describe("token manager", () => {
  it("reveals the secret once after creation and refreshes the list", async () => {
    const { client } = fakeTokenStore();
    const manager = createTokenManager(client);
    await manager.refresh();
    expect(manager.state.tokens).toEqual([]);

    await manager.create("  laptop  ");
    expect(manager.state.revealedSecret).toEqual({ name: "laptop", secret: "ddf_secret-1" });
    expect(manager.state.tokens.map((token) => token.name)).toEqual(["laptop"]);
    expect(JSON.stringify(manager.state.tokens)).not.toContain("ddf_secret-1");

    manager.dismissSecret();
    expect(manager.state.revealedSecret).toBeUndefined();
    await manager.refresh();
    expect(manager.state.revealedSecret).toBeUndefined();
  });

  it("revokes a token and reports failures without losing state", async () => {
    const { client } = fakeTokenStore();
    const manager = createTokenManager(client);
    await manager.create("ci");
    await manager.revoke("id-1");
    expect(manager.state.tokens[0]?.revoked).toBe(true);

    await manager.revoke("nope");
    expect(manager.state.error).toBe("The token could not be revoked.");
    expect(manager.state.tokens).toHaveLength(1);
  });

  it("rejects blank names without calling the API", async () => {
    const { client, requests } = fakeTokenStore();
    const manager = createTokenManager(client);
    await manager.create("   ");
    expect(manager.state.error).toBe("Enter a name for the token.");
    expect(manager.state.tokens).toEqual([]);
    expect(requests).toHaveLength(0);
  });

  it("calls the session routes with the store's CSRF header", async () => {
    const { client, requests } = fakeTokenStore();
    const manager = createTokenManager(client);
    await manager.create("ci");
    await manager.revoke("id-1");

    expect(requests.map((request) => `${request.method} ${new URL(request.url).pathname}`)).toEqual(
      ["POST /v1/me/tokens", "GET /v1/me/tokens", "DELETE /v1/me/tokens/id-1", "GET /v1/me/tokens"],
    );
    for (const request of requests) {
      expect(request.credentials).toBe("include");
      if (request.method !== "GET") expect(request.headers.get("x-store-request")).toBe("1");
    }
  });
});
