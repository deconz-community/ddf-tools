import { z } from "zod";
import { defineEndpoint } from "../../core/endpoint.js";
import { publicUserSchema } from "../schemas.js";

const category = "Users";

export const get = defineEndpoint({
  method: "GET",
  path: "/v1/users/:id",
  category,
  destructive: false,
  description: "Get a store account's public profile.",
  params: {
    id: {
      in: "path",
      schema: z.string().min(1),
      description: "The store account's id.",
      knownParam: "user/id",
      resource: "user",
    },
  },
  response: { type: "json", schema: publicUserSchema },
});

export const find = defineEndpoint({
  method: "GET",
  path: "/v1/users",
  category,
  destructive: false,
  description: "Find the store account that owns a public signing key.",
  params: {
    public_key: {
      in: "query",
      schema: z.string().min(1),
      description: "The public signing key, in hexadecimal.",
      knownParam: "user/public-key",
    },
  },
  response: { type: "json", schema: publicUserSchema },
});
