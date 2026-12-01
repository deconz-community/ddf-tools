# api-client throws a single ApiError instead of returning Results

`@deconz-community/api-client` throws one `ApiError` class, discriminated by `kind` (`network`, `http`, `deconz`, `store`, `parse`), instead of returning ts-results-es `Result` values like the old `rest-client` did. Throwing keeps call sites in the CLI, the agent skill and the toolbox short, and removes a dependency whose API leaked into about ten toolbox files. A gateway response that mixes successes and errors still throws, with the already-applied successes carried on `error.partial`.

## Consequences

- Batch operations (`uploadBundles`) are the exception: they return one result per item (`success`, `error.code`), because `ddf-tools-action` branches on `error.code === "bundle_hash_already_exists"`.
- Migrating the toolbox means replacing every `isOk()` / `unwrap()` call site; that work belongs to the migration plan.
