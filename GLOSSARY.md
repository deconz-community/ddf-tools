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
_Note_: the CLI command `auth token` is a generic name for "print the saved secret": with `-g <profile>` it prints an API key, with `--store` a store token.

**Gateway profile**:
A gateway saved on the user's machine under a chosen name, together with the API key to reach it; one profile is the default. A gateway is identified by its bridge ID, so it has at most one profile.
_Avoid_: Context, connection, host

**Endpoint**:
One operation of a remote API, identified by an HTTP method and a path, together with what it accepts and returns.
_Avoid_: Route (reserved for the plugin's dispatch side), alias

**Event**:
A message a gateway pushes on its own to signal that a resource was added, changed or deleted, or that a scene was called.
_Avoid_: Notification, websocket message, push

### Store

**Store**:
The DDF store service, where DDF bundles are published, searched, signed and downloaded.
_Avoid_: Marketplace, registry

**DDF bundle**:
A single file packaging one DDF with the files it depends on, which is validated, signed and published to a store as a unit.
_Avoid_: Package, archive, DDB (that is only the file extension)

**Bundle state**:
How far a DDF bundle has been vetted on a store: alpha, beta, stable or deprecated, given by the store's own signatures on it; deprecated overrides the others.
_Avoid_: Status, channel, `state` (on a gateway, that is a resource's current values)

**Store account**:
A user's identity on a store, which owns the store tokens issued on its behalf. The user's machine saves at most one store account per store URL; one is the default.
_Avoid_: Store user, store login, store profile

**Public user**:
Another store account as the store shows it to everyone: its user name, public key and whether it is a contributor, without any secret.
_Avoid_: Store user, profile

**Store token**:
A bearer secret that authenticates a client to the store on behalf of a store account.
_Avoid_: API key (that is a gateway secret)
