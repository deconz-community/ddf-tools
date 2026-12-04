import { z } from "zod";

/** A body field the caller must give. */
export const required = <S extends z.ZodType>(
  schema: S,
  description: string,
  sample?: z.input<S>,
) => ({ in: "body", schema, description, ...(sample === undefined ? {} : { sample }) }) as const;

/** A body field the caller may give. */
export const optional = <S extends z.ZodType>(
  schema: S,
  description: string,
  sample?: z.input<S>,
) =>
  ({
    in: "body",
    schema: schema.optional(),
    description,
    ...(sample === undefined ? {} : { sample }),
  }) as const;

/** For writes whose fields are all optional: refuse an empty change, path parameters aside. */
export const atLeastOneFieldBesides = (...pathParams: string[]) => ({
  check: (params: Record<string, unknown>) =>
    Object.entries(params).some(([key, value]) => !pathParams.includes(key) && value !== undefined),
  message: "give at least one field to change.",
});

/** `atLeastOneFieldBesides` the resource `id`. */
export const atLeastOneField = atLeastOneFieldBesides("id");

/** A resource id in the path, resolvable by name. */
export const resourceId = <R extends string>(resource: R, description: string) =>
  ({
    in: "path",
    schema: z.string().min(1),
    description,
    knownParam: `${resource}/id`,
    resource,
    sample: "1",
  }) as const;

/** `?maxrecords=&fromtime=` of the history endpoints (`getLightData`, `getSensorData`). */
export const historyQuery = {
  maxrecords: {
    in: "query",
    schema: z.number().int().min(1),
    description: "The number of records to return.",
    sample: 100,
  },
  fromtime: {
    in: "query",
    schema: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/),
    description: "The first time to return, as `YYYY-MM-DDThh:mm:ss`.",
    sample: "2026-01-01T00:00:00",
  },
} as const;

/** A device's uniqueid in the path (`00:11:22:33:44:55:66:77`), its MAC address. */
export const deviceUniqueId = {
  in: "path",
  schema: z.string().regex(/^[0-9a-fA-F]{2}(:[0-9a-fA-F]{2}){7}$/),
  description: "The device's uniqueid: its MAC address, as `00:11:22:33:44:55:66:77`.",
  knownParam: "device/uniqueid",
  resource: "device",
  sample: "00:11:22:33:44:55:66:77",
} as const;
