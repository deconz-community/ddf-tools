# DDF store concepts

Background for working with the store. Module names are the CLI's (`ddf-tools store <module>`).

## Store

The DDF store service, where DDF bundles are published, searched, signed and downloaded. Anyone can read it; writing needs a store account. The official store is `https://ddf.cryonet.io`; another store is reached with `-s <url>`.

## DDF bundles

- **DDF bundle** (`bundle`): one `.ddb` file packaging a DDF with the files it depends on. It is validated, signed, published, deprecated and downloaded as a unit. Its id on the store is the bundle's hash, so the same bytes cannot be published twice (`bundle_hash_already_exists`).
- A DDF evolves as successive bundles. `bundle search` returns the latest bundle of each DDF; `bundle versions <id>` lists every bundle of that DDF, newest first.
- **DDF UUID** (`uuid`): the stable identifier written in a DDF file, shared by all its bundles. `store uuid generate --count N` reserves fresh UUIDs for the store account; a UUID no uploaded bundle uses before its `expire_at` is released. `ddf-tools bulk uuid` (in the `ddf-tools` skill) writes missing UUIDs into local DDF files.

## Bundle state

How far a bundle has been vetted on the store: `alpha`, `beta`, `stable` or `deprecated`. It is not a stored label: it follows from the store's own (system) signatures on the bundle.

- No system signature: `alpha`.
- `bundle sign <id> --state beta|stable` replaces any previous beta or stable system signature; `--state alpha` removes it. `beta` and `stable` need a contributor account.
- `bundle deprecate <id> --message "<why, 10 characters or more>"` adds the deprecation signature, which overrides the other states. `--message null` clears it.
- `bundle upload --state` sets the state the bundle is published at.

Do not confuse it with a gateway resource's `state` (the current values of a light or sensor).

## Signatures

A bundle carries a list of signatures, each made with a key:

- **system** signatures come from the store's own keys and give the bundle state;
- **user** signatures come from a store account's key pair. `bundle search --has-key <public key>` lists bundles signed with a key, and `user find --public-key <key>` names the store user who owns it.

## Store account

A user's identity on a store; `account get` returns the signed-in one. It holds the user's key pair (`public_key`, and `private_key`, a secret masked in every output unless `--show-secrets`) and whether the user is a contributor. `account update` changes the user name or the keys. The machine saves at most one store account per store URL, with a store token rather than the password; `auth … --store` manages them (see the `ddf-tools` skill).

`user get <id>` shows another store user's public profile.
