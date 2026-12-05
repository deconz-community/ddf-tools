# api-client throws a single ApiError instead of returning Results

`@deconz-community/api-client` throws one `ApiError` class, discriminated by `kind` (`network`, `http`, `deconz`, `store`, `parse`), instead of returning ts-results-es `Result` values like the old `rest-client` did. Throwing keeps call sites in the CLI, the agent skill and the toolbox short, and removes a dependency whose API leaked into about ten toolbox files. A gateway response that mixes successes and errors still throws, with the already-applied successes carried on `error.partial`.

## Consequences

- Batch operations are an exception: they return one result per item (`success`, `error.code`), so that one refused item does not hide the others. This covers the store's `uploadBundles`, on which `ddf-tools-action` branches with `error.code === "bundle_hash_already_exists"`, and the gateway's `uploadBundles`. A failure before any item is sent (the gateway or store cannot be reached) still throws.
- Diagnoses are the other exception: `findGateway` returns a `code` (`ok`, `invalid_api_key`, `bridge_id_mismatch`, `config_failed`, `unreachable`), because each of these is an expected answer to "where is this gateway and does it take this key", not a failure. An `ApiError` met on the way is carried in the result (`config_failed`) rather than thrown.
- Migrating the toolbox means replacing every `isOk()` / `unwrap()` call site; that work belongs to the migration plan.
