import { z } from "zod";
import { defineEndpoint } from "../../core/endpoint.js";
import { accountSchema } from "../schemas.js";

const category = "Account";

const signingKey = z.string().trim().min(1).max(2048).nullable().optional();

export const get = defineEndpoint({
  method: "GET",
  path: "/v1/me",
  category,
  destructive: false,
  description: "Get the signed-in store account, private signing key included.",
  params: {},
  response: { type: "json", schema: accountSchema },
});

export const update = defineEndpoint({
  method: "PATCH",
  path: "/v1/me",
  category,
  destructive: false,
  description:
    "Update the signed-in store account. Only the given fields change; `null` clears a key.",
  params: {
    username: {
      in: "body",
      schema: z.string().trim().min(1).max(100).optional(),
      description: "The public username.",
      sample: "zehir",
    },
    public_key: {
      in: "body",
      schema: signingKey,
      description: "The public signing key, in hexadecimal.",
      knownParam: "user/public-key",
    },
    private_key: {
      in: "body",
      schema: signingKey,
      description: "The private signing key, in hexadecimal, used by the store to sign uploads.",
      secret: true,
    },
  },
  refine: {
    check: (params) => Object.values(params).some((value) => value !== undefined),
    message: "Give at least one field to update.",
  },
  response: { type: "json", schema: accountSchema },
});
