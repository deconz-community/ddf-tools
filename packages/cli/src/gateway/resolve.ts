import { CliError, ExitCode } from "../core/errors";

/** A resource a name could designate, as listed in errors. */
export interface Candidate {
  id: string;
  name: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function candidatesOf(entries: Array<[string, Record<string, unknown>]>): Candidate[] {
  return entries.map(([id, item]) => ({
    id,
    name: typeof item.name === "string" ? item.name : "",
  }));
}

/**
 * The id `value` designates in a collection keyed by id: the id itself, an
 * exact `uniqueid`, an exact name (case-insensitive), or a part of a single
 * name. `exact` refuses that last one, for destructive commands.
 */
export function resolveResourceId(
  collection: unknown,
  value: string,
  options: { resource: string; module: string; exact: boolean },
): string {
  const { resource, module, exact } = options;
  const entries = Object.entries(isRecord(collection) ? collection : {}).filter(
    (entry): entry is [string, Record<string, unknown>] => isRecord(entry[1]),
  );
  if (entries.some(([id]) => id === value)) return value;
  const byUniqueId = entries.find(([, item]) => item.uniqueid === value);
  if (byUniqueId) return byUniqueId[0];

  const wanted = value.toLowerCase();
  const nameOf = (item: Record<string, unknown>) =>
    typeof item.name === "string" ? item.name.toLowerCase() : "";
  const named = entries.filter(([, item]) => nameOf(item) === wanted);
  if (named.length === 1) return named[0]![0];
  if (named.length > 1) throw ambiguous(resource, value, candidatesOf(named));

  const partial = entries.filter(([, item]) => nameOf(item).includes(wanted));
  if (partial.length > 0 && exact) {
    throw new CliError({
      exitCode: ExitCode.usage,
      kind: "usage",
      code: "exact_name_required",
      message: `No ${resource} is named exactly "${value}", and a destructive command does not take part of a name.`,
      hint: "Give the id, the uniqueid or the exact name.",
      candidates: candidatesOf(partial),
    });
  }
  if (partial.length === 1) return partial[0]![0];
  if (partial.length > 1) throw ambiguous(resource, value, candidatesOf(partial));
  throw new CliError({
    exitCode: ExitCode.notFound,
    kind: "usage",
    code: "resource_not_found",
    message: `No ${resource} matches "${value}".`,
    hint: `Give an id, a uniqueid or a name; list them with \`ddf-tools gateway ${module} list\`.`,
  });
}

function ambiguous(resource: string, value: string, candidates: Candidate[]) {
  return new CliError({
    exitCode: ExitCode.usage,
    kind: "usage",
    code: "ambiguous_name",
    message: `"${value}" matches ${candidates.length} ${resource}s.`,
    hint: "Give the id, the uniqueid or the exact name.",
    candidates,
  });
}
