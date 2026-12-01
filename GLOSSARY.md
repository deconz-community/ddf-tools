# ddf-tools

Tooling around deCONZ Device Description Files (DDF): building, validating and publishing DDF bundles, and driving deCONZ gateways.

## Language

### Gateways

**Gateway**:
A running deCONZ instance exposing the REST API of the `deconz-rest-plugin`, reached on the LAN or behind an HTTPS proxy.
_Avoid_: Bridge, host, deCONZ server

**API key**:
The secret a gateway issues to a client, which grants full access to that gateway's REST API.
_Avoid_: Username, token, password

**Endpoint**:
One operation of a remote API, identified by an HTTP method and a path, together with what it accepts and returns.
_Avoid_: Route (reserved for the plugin's dispatch side), alias

### Store

**Store**:
The DDF store service, where DDF bundles are published, searched, signed and downloaded.
_Avoid_: Marketplace, registry

**Store token**:
A bearer secret that authenticates a client to the store on behalf of a store account.
_Avoid_: API key (that is a gateway secret)
