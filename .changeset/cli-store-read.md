---
"@deconz-community/cli": major
---

Ajoute le groupe `store`, généré depuis `@deconz-community/api-client/store` : `store bundle search|get|versions`, `store user get|find` et `store health get` fonctionnent sans compte, et `store api` atteint n'importe quel endpoint (chemin brut ou endpoint nommé, sortie JSON, `--raw`). `-s, --store-url` choisit le store n'importe où après `store`, sinon `DDF_STORE_URL`, sinon `https://ddf.cryonet.io` ; `bundle` et `bulk uuid` acceptent aussi `-s` et `DDF_STORE_URL`.

Nouveau socle de sortie : `--output <human|json>` et `--json` (priorité flag > `DDF_OUTPUT` > `settings` > `human`), stdout réservé aux données, codes de sortie 0 à 6 et erreur `{ "error": { kind, code, message, hint } }` sur stderr en JSON pour les commandes `store` et `settings`. `settings get|set|list` enregistre les réglages dans `config.json` (`DDF_TOOLS_CONFIG_DIR`, sinon XDG ou `%APPDATA%`). `--help --json` décrit le CLI à tous les niveaux. `--read-only` ou `DDF_READ_ONLY=1` refuse toute écriture distante (`store api` hors `GET`, `bundle --upload`, `bulk uuid`) avec le code 2.
