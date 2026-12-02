import { describe, expect, it } from "vite-plus/test";
import * as store from "../src/store/index.js";
import type { EndpointDefinition } from "../src/store/index.js";

const modules = {
  account: store.account,
  auth: store.auth,
  avatar: store.avatar,
  bundle: store.bundle,
  health: store.health,
  token: store.token,
  user: store.user,
  uuid: store.uuid,
} as Record<string, Record<string, EndpointDefinition>>;

const endpoints = Object.entries(modules).flatMap(([module, members]) =>
  Object.entries(members).map(([key, endpoint]) => ({ name: `${module}.${key}`, endpoint })),
);

const named = (keep: (endpoint: EndpointDefinition) => boolean) =>
  endpoints
    .filter(({ endpoint }) => keep(endpoint))
    .map(({ name }) => name)
    .sort();

describe("store endpoint metadata", () => {
  it("keeps authentication, store tokens and avatars out of generated interfaces", () => {
    expect(named((endpoint) => endpoint.internal === true)).toEqual([
      "auth.confirmPasswordReset",
      "auth.login",
      "auth.logout",
      "auth.register",
      "auth.requestPasswordReset",
      "auth.verifyEmail",
      "avatar.delete",
      "avatar.get",
      "avatar.upload",
      "token.create",
      "token.delete",
      "token.list",
    ]);
  });

  it("marks only bundle.deprecate as destructive, explicitly on every endpoint", () => {
    expect(endpoints.filter(({ endpoint }) => typeof endpoint.destructive !== "boolean")).toEqual(
      [],
    );
    expect(named((endpoint) => endpoint.destructive)).toEqual(["bundle.deprecate"]);
  });

  it("marks the private signing key as a secret", () => {
    const secrets = endpoints.flatMap(({ name, endpoint }) =>
      Object.entries(endpoint.params)
        .filter(([, param]) => param.secret)
        .map(([param]) => `${name}:${param}`),
    );
    expect(secrets).toEqual(["account.update:private_key"]);
  });

  it("names the resource behind each bundle and user id", () => {
    const resources = endpoints.flatMap(({ name, endpoint }) =>
      Object.entries(endpoint.params)
        .filter(([, param]) => param.resource)
        .map(([param, definition]) => `${name}:${param}=${definition.resource}`),
    );
    expect(resources).toEqual([
      "bundle.get:id=bundle",
      "bundle.versions:id=bundle",
      "bundle.download:id=bundle",
      "bundle.sign:id=bundle",
      "bundle.deprecate:id=bundle",
      "user.get:id=user",
    ]);
  });

  it("gives the bundle lists their table columns", () => {
    expect(store.bundle.search.display?.columns).toEqual([
      "id",
      "vendor",
      "product",
      "version_deconz",
      "source_last_modified",
    ]);
    expect(store.bundle.versions.display?.columns).toEqual(store.bundle.search.display?.columns);
  });
});
