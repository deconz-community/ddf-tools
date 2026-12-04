/**
 * User parameters: values an application stores on the gateway (Phoscon keeps
 * its settings there). A value is stored as the JSON text it was sent as, and
 * returned as that text. Checked against `deconz-rest-plugin` at `c12ae71`.
 */
import { z } from "zod";
import { defineEndpoint } from "../../core/endpoint.js";
import { changesSchema } from "../schemas.js";

const category = "User parameters";

const key = {
  in: "path",
  schema: z.string().min(1),
  description: "The parameter's key.",
  knownParam: "userparameter/key",
  sample: "theme",
} as const;

const value = {
  in: "json",
  schema: z.json(),
  description: "The value, stored as its JSON text.",
  sample: { dark: true },
} as const;

/** The stored values, keyed by parameter, as JSON text. */
const storedSchema = z.record(z.string(), z.string());

// rest_userparameter.cpp · getAllUserParameter
export const list = defineEndpoint({
  method: "GET",
  path: "/userparameter",
  category,
  destructive: false,
  description: "List the user parameters, keyed by key, as JSON text.",
  params: {},
  response: { type: "json", schema: storedSchema },
});

// rest_userparameter.cpp · getUserParameter
export const get = defineEndpoint({
  method: "GET",
  path: "/userparameter/:key",
  category,
  destructive: false,
  description: "Get one user parameter, as `{ <key>: <JSON text> }`.",
  params: { key },
  response: { type: "json", schema: storedSchema },
});

// rest_userparameter.cpp · createUserParameter
export const create = defineEndpoint({
  method: "POST",
  path: "/userparameter",
  category,
  destructive: false,
  description: "Store a value under a new numeric key, and return the key.",
  params: { value },
  response: { type: "json", schema: z.object({ id: z.string() }) },
});

// rest_userparameter.cpp · addUserParameter
export const createNamed = defineEndpoint({
  method: "POST",
  path: "/userparameter/:key",
  category,
  destructive: false,
  description: "Store a value under a key that does not exist yet.",
  params: { key, value },
  response: { type: "json", schema: changesSchema },
});

// rest_userparameter.cpp · modifyUserParameter
export const update = defineEndpoint({
  method: "PUT",
  path: "/userparameter/:key",
  category,
  destructive: false,
  description: "Store a value under a key, replacing the current one.",
  params: { key, value },
  response: { type: "json", schema: changesSchema },
});

// rest_userparameter.cpp · deleteUserParameter
const remove = defineEndpoint({
  method: "DELETE",
  path: "/userparameter/:key",
  category,
  destructive: true,
  description: "Delete a user parameter.",
  params: { key },
  response: { type: "json", schema: changesSchema },
});

export { remove as delete };
