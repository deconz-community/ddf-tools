/**
 * Plugin routes the gateway client does not cover, for the conformance test.
 * Keys are `routeKeys` of `plugin-routes.ts`: method, then the path with `*`
 * for the API key and parameters.
 *
 * The websocket is not listed: it is not an HTTP route of the dispatch (it has
 * its own port), and the client reaches it through `events()`.
 */

/** Routes the client leaves out on purpose, each with its reason. */
export const EXCLUDED_ROUTES: Record<string, string> = {
  "ANY /api/*/scenes/…":
    "`rest_scenes.cpp · handleScenesApi` is a stub that answers `{}` to everything; scenes live under `/groups/<id>/scenes`.",
  "POST /api/*/alarmsystems":
    "`AS_handleAlarmSystemsApi` answers 501: alarm systems cannot be created through the API.",
  "GET /api/*/gateways":
    "The gateways API (`rest_gateways.cpp`) is compiled out (`USE_GATEWAY_API` is not defined).",
  "GET /api/*/gateways/*":
    "The gateways API (`rest_gateways.cpp`) is compiled out (`USE_GATEWAY_API` is not defined).",
  "PUT /api/*/gateways/*/state":
    "The gateways API (`rest_gateways.cpp`) is compiled out (`USE_GATEWAY_API` is not defined).",
  "POST /api/*/gateways/*/cascadegroup":
    "The gateways API (`rest_gateways.cpp`) is compiled out (`USE_GATEWAY_API` is not defined).",
  "DELETE /api/*/gateways/*/cascadegroup":
    "The gateways API (`rest_gateways.cpp`) is compiled out (`USE_GATEWAY_API` is not defined).",
  "OPTIONS /*": "The CORS preflight of `handleHttpRequest`, sent by browsers on their own.",
  "GET /description.xml":
    "The UPnP description SSDP points to (`LOCATION`), not part of the REST API.",
  "PUT /api/*/config/wifi/updated":
    "`handleConfigLocalApi`: called by the gateway's own Wi-Fi scripts, from its host only.",
  "PUT /api/*/config/homebridge/updated":
    "`handleConfigLocalApi`: called by the gateway's own Homebridge scripts, from its host only.",
  "PUT /api/*/config/wifi/scanresult":
    "`handleConfigLocalApi`: called by the gateway's own Wi-Fi scripts, from its host only.",
};
