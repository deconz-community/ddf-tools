# Gateway endpoints are hand-written and annotated with their C source

Gateway endpoint definitions in `@deconz-community/api-client` are written by hand (by Claude), not generated from the `deconz-rest-plugin` C++ code. Routing there is hand-written `if/else` dispatch, so method and path can be scraped, but body parameters only partly and response shapes not at all. Each endpoint records the plugin file and function it mirrors (`rest_lights.cpp · getLightState`), and each resource module records the plugin commit it was checked against, so updating means diffing that commit against the current plugin.

## Consequences

- Line numbers are deliberately not recorded: they drift with every plugin commit.
- A manual `check:endpoints <plugin path>` script compares declared (method, path) pairs with the plugin's dispatch comments. It is a hint, not a proof, because those comments occasionally drift from the code, and it is not a CI job because the plugin lives in another repo.
- Store endpoints use the same definition format, written by hand and tested in-process against the Hono app, rather than Hono's RPC client, so the published types do not depend on the private store app.
