import { z } from "zod";
import { defineEndpoint } from "../../core/endpoint.js";
import { storeTokenSchema } from "../schemas.js";

// Store tokens are managed from a browser session only: a store token cannot mint or revoke tokens.
const category = "Store tokens";

export const list = defineEndpoint({
  method: "GET",
  path: "/v1/me/tokens",
  category,
  destructive: false,
  internal: true,
  description: "List the signed-in account's store tokens, newest first, without their secrets.",
  params: {},
  response: { type: "json", schema: z.object({ items: z.array(storeTokenSchema) }) },
});

export const create = defineEndpoint({
  method: "POST",
  path: "/v1/me/tokens",
  category,
  destructive: false,
  internal: true,
  description: "Create a store token. Its secret is returned only once.",
  params: {
    name: {
      in: "body",
      schema: z.string().trim().min(1).max(100),
      description: "A name to recognise the token by.",
      sample: "ddf-tools CLI on laptop",
    },
  },
  response: { type: "json", schema: storeTokenSchema.extend({ secret: z.string() }) },
});

const remove = defineEndpoint({
  method: "DELETE",
  path: "/v1/me/tokens/:id",
  category,
  destructive: false,
  internal: true,
  description: "Revoke a store token.",
  params: {
    id: {
      in: "path",
      schema: z.string().min(1),
      description: "The token's id.",
      knownParam: "token/id",
    },
  },
  response: { type: "empty" },
});

export { remove as delete };
