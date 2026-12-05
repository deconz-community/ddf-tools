---
"@deconz-community/api-client": major
---

First release of `@deconz-community/api-client`, typed clients for the DDF store and deCONZ gateway APIs, in three entries: `/store` (the store client), `/gateway` (the gateway client, discovery through Phoscon, `findGateway`, events; it runs in browsers and loads no `node:` module) and `/gateway/node` (`/gateway` plus SSDP discovery). Every failure throws one `ApiError` class, shared by the three entries.

It replaces `@deconz-community/store-api-client`, which gets no new version: import the store client from `@deconz-community/api-client/store` instead. Requires Node.js 22 or later.
