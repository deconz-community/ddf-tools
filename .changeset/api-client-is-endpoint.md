---
"@deconz-community/api-client": minor
---

Add `isEndpoint(value)`, exported from `/store` and `/gateway`: whether a value is an endpoint made by `defineEndpoint`, for code that walks the endpoint modules, which also export schemas and helpers. `defineEndpoint` now returns a copy carrying a `Symbol.for("@deconz-community/api-client/endpoint")` mark, shared by every copy of the package; a spread copy keeps it, and `Object.keys` and `JSON.stringify` do not show it.
