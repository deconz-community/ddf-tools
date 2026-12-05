# Gateway endpoints are hand-written and annotated with their C source

Gateway endpoint definitions in `@deconz-community/api-client` are written by hand (by Claude), not generated from the `deconz-rest-plugin` C++ code. Routing there is hand-written `if/else` dispatch, so method and path can be scraped, but body parameters only partly and response shapes not at all. Each endpoint records the plugin file and function it mirrors (`rest_lights.cpp · getLightState`), and each resource module records the plugin commit it was checked against, so updating means diffing that commit against the current plugin.

## Consequences

- Line numbers are deliberately not recorded: they drift with every plugin commit.
- A conformance test in `vp test` compares declared (method, path) pairs with the plugin's dispatch, read from the `lib/deconz-rest-plugin` submodule at the pinned commit. It parses the dispatch conditions (`req.path.size()`, the method, the literal segments), not the comments above them, which drift from the code. It runs in CI and fails on an endpoint without a route and on a route that is neither covered nor in its documented list of exclusions. It replaces the manual `check:endpoints` script planned at first; see « Stratégie de test du client API et du CLI » (#165).
- Store endpoints use the same definition format, written by hand and tested in-process against the Hono app, rather than Hono's RPC client, so the published types do not depend on the private store app.
