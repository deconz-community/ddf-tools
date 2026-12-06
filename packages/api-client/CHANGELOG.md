# @deconz-community/api-client

## 1.0.0

### Major Changes

- 09cb1f8: First release of `@deconz-community/api-client`, typed clients for the DDF store and deCONZ gateway APIs, in three entries: `/store` (the store client), `/gateway` (the gateway client, discovery through Phoscon, `findGateway`, events; it runs in browsers and loads no `node:` module) and `/gateway/node` (`/gateway` plus SSDP discovery). Every failure throws one `ApiError` class, shared by the three entries.
  
  It replaces `@deconz-community/store-api-client`, which gets no new version: import the store client from `@deconz-community/api-client/store` instead. Requires Node.js 22 or later.

### Minor Changes

- a556d29: Add `isEndpoint(value)`, exported from `/store` and `/gateway`: whether a value is an endpoint made by `defineEndpoint`, for code that walks the endpoint modules, which also export schemas and helpers. `defineEndpoint` now returns a copy carrying a `Symbol.for("@deconz-community/api-client/endpoint")` mark, shared by every copy of the package; a spread copy keeps it, and `Object.keys` and `JSON.stringify` do not show it.

### Patch Changes

- 57fdc05: Lights and sensors accept `nwkaddress`, the Zigbee network address recent deCONZ versions send: their responses no longer report it as an unrecognized key.
- cec55ea: The gateway endpoints are checked against `deconz-rest-plugin` at `497fe78`: its routes are unchanged since `c12ae71`.
- 6e0f99f: Query values keep their `:` unencoded, as path segments already did: deCONZ does not decode `%3A`, so `getSensorData` and `getLightData` rejected every `fromtime`.
