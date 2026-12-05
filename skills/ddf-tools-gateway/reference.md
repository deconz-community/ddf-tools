# deCONZ concepts

Background for driving a gateway. Module names are the CLI's (`ddf-tools gateway <module>`).

## Resources

- **light** (`light`): anything that is controlled: bulbs, plugs, covers, thermostats' actuators, sirens. Its `state` holds what you change (`on`, `bri`, `ct`, `xy`, `lift`…).
- **sensor** (`sensor`): anything that reports: buttons, motion, temperature, open/close, and also virtual sensors (`CLIPPresence`, daylight). Its `state` is read-only telemetry (`buttonevent`, `presence`, `temperature` in hundredths of a degree).
- **group** (`group`): a set of lights driven together. Its `action` is set like a light's `state`. Group `0` is the implicit "all lights" group.
- **scene** (`scene`): stored light states inside one group; always addressed through its group (`<gid> <sid>`).
- **device** (`device`): the physical Zigbee node, identified by its `uniqueid` (IEEE address, `00:11:22:33:44:55:66:77`). One device exposes several lights and sensors, each with a `uniqueid` suffixed by endpoint and cluster (`00:11:22:33:44:55:66:77-01-0402`).
- **alarm system** (`alarm-system`): arms and disarms on its own; its devices (sensors that trigger it, keypads that arm it) are added by `uniqueid`.
- **DDF** (`ddf`): the bundles (`.ddb`) the gateway holds, which describe how it handles each device model.
- **rule**, **schedule**, **resourcelink**: gateway-side automations and the links that bind resources together (used by Phoscon).

## `state` vs `config`

- `state` is the current, changing value (on/off, brightness, last button press). Setting a light's state sends a Zigbee command.
- `config` is configuration (`on` = enabled, `reachable`, `battery`, `offset`, `sensitivity`). Changing it writes device settings, often only when a battery device next wakes up.

`reachable: false` means the gateway lost contact with the device; commands may be accepted but not delivered.

## Ids

Light, sensor and group ids are small integers assigned by the gateway and reused after deletion. Use `uniqueid` when you need a stable reference across sessions.
