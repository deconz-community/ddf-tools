import { describe, expect, it } from "vite-plus/test";
import { account, auth, createStoreClient, token, user } from "../src/store/index.js";
import { browserFetch, inMemoryStore, recordingFetch, storeUrl } from "./support/store.js";

function storeWithMailer() {
  const verifications: string[] = [];
  const resets: string[] = [];
  const store = inMemoryStore({
    mailer: {
      async sendVerification(_email, secret) {
        verifications.push(secret);
      },
      async sendPasswordReset(_email, secret) {
        resets.push(secret);
      },
    },
  });
  return { ...store, verifications, resets };
}

const credentials = { email: "toolbox@example.com", password: "A secure Passw0rd!" };

describe("store account endpoints", () => {
  it("registers, verifies, signs in, updates the account, resets the password and signs out", async () => {
    const { app, verifications, resets } = storeWithMailer();
    const session = createStoreClient({ baseUrl: storeUrl, fetch: browserFetch(app) });

    const registration = await session.request(auth.register, {
      ...credentials,
      username: "Toolbox",
    });
    expect(registration.verification_required).toBe(true);
    await session.request(auth.verifyEmail, { token: verifications[0]! });

    const login = await session.request(auth.login, credentials);
    expect(login.user.id).toBe(registration.user.id);

    await session.request(account.update, {
      public_key: "toolbox-public-key",
      private_key: "toolbox-private-key",
    });
    expect(await session.request(account.get)).toMatchObject({
      email: credentials.email,
      private_key: "toolbox-private-key",
    });
    expect(await session.request(user.get, { id: registration.user.id })).toMatchObject({
      username: "Toolbox",
      public_key: "toolbox-public-key",
    });
    expect(await session.request(user.find, { public_key: "toolbox-public-key" })).toMatchObject({
      id: registration.user.id,
    });

    await session.request(auth.requestPasswordReset, { email: credentials.email });
    await session.request(auth.confirmPasswordReset, {
      token: resets[0]!,
      password: "A newer Passw0rd!",
    });
    await expect(session.request(account.get)).rejects.toMatchObject({
      kind: "store",
      status: 401,
      code: "unauthenticated",
    });

    await session.request(auth.login, { ...credentials, password: "A newer Passw0rd!" });
    await session.request(auth.logout);
    await expect(session.request(account.get)).rejects.toMatchObject({ code: "unauthenticated" });
  });

  it("creates a store token in a session, then authenticates with it as a Bearer without cookies", async () => {
    const { app } = inMemoryStore();
    const session = createStoreClient({ baseUrl: storeUrl, fetch: browserFetch(app) });
    await session.request(auth.register, { ...credentials, username: "Cli" });
    await session.request(auth.login, credentials);

    const created = await session.request(token.create, { name: "laptop" });
    expect(created.secret).toMatch(/^ddf_/);
    const listed = await session.request(token.list);
    expect(listed.items).toEqual([expect.objectContaining({ id: created.id, name: "laptop" })]);
    expect(listed.items[0]).not.toHaveProperty("secret");
    await session.request(auth.logout);

    const { requests, fetch } = recordingFetch((request) => app.fetch(request));
    const bearer = createStoreClient({ baseUrl: storeUrl, token: created.secret, fetch });
    expect(await bearer.request(account.get)).toMatchObject({ email: credentials.email });
    expect(await bearer.request(account.update, { username: "Cli 2" })).toMatchObject({
      username: "Cli 2",
    });
    expect(requests[0]!.headers.get("authorization")).toBe(`Bearer ${created.secret}`);
    expect(requests[0]!.credentials).toBe("omit");
    expect(requests[1]!.headers.get("x-store-request")).toBe("1");

    await session.request(auth.login, credentials);
    await session.request(token.delete, { id: created.id });
    await expect(bearer.request(account.get)).rejects.toMatchObject({
      kind: "store",
      status: 401,
      code: "token_revoked",
    });
    await expect(session.request(token.delete, { id: "missing" })).rejects.toMatchObject({
      status: 404,
      code: "token_not_found",
    });
  });

  it("sends the session cookie when no token is set", async () => {
    const { requests, fetch } = recordingFetch(() => Response.json({}));
    const client = createStoreClient({ baseUrl: storeUrl, fetch });

    await client.request(auth.login, credentials);

    expect(requests[0]!.credentials).toBe("include");
    expect(requests[0]!.headers.get("authorization")).toBeNull();
    expect(requests[0]!.headers.get("x-store-request")).toBe("1");
  });
});
