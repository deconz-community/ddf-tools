# The store accepts a mutation without Origin when it carries X-Store-Request

The store's CSRF check (`apps/store/src/http/app.ts`) lets a non-`GET` request authenticated by session cookie through when it has no `Origin` header but carries `X-Store-Request: 1`. Before, it also required an allowed `Origin`, which only a browser sends, so `ddf-tools auth login --store` could not sign in and mint its store token.

Dropping the `Origin` requirement in that one case does not weaken the check against browsers, because the custom header already stops them. A cross-site HTML form cannot set the header. A cross-site `fetch` that sets it needs a CORS preflight, which carries `Origin` and fails for an origin that is not allowed. So a request without `Origin` but with the header comes from a client outside a browser, which does not hold a victim's cookies.

## Considered options

- **Make the CLI send `Origin: <store URL>`.** Rejected: it works only when the store's own URL is in `CORS_ORIGINS` (which lists the toolbox), and it makes the CLI claim a browser origin it does not have.
- **Allow the exception only on `/v1/auth/login`.** Rejected: the reasoning above does not depend on the route, and the CLI also needs `POST /v1/me/tokens` and `POST /v1/auth/logout` with the session cookie.

## Consequences

- A present `Origin` that is not allowed, the literal `null` included (sandboxed iframes, local files), is still refused, preflight included.
- The custom header is now the only CSRF barrier for clients without `Origin`: it must stay mandatory, and `X-Store-Request` must never be accepted on a preflight from an unknown origin. `apps/store/test/auth.test.ts` and `apps/store/test/tokens.test.ts` pin both cases.
- Requests with `Authorization: Bearer` are unaffected: they carry no ambient credential and skip the check.
