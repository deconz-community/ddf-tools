import { z } from "zod";
import { defineEndpoint } from "../../core/endpoint.js";
import { publicUserSchema } from "../schemas.js";

const category = "Users";

export const get = defineEndpoint({
  method: "GET",
  path: "/v1/users/:id",
  category,
  destructive: false,
  description: "Get a store user's public profile.",
  params: {
    id: {
      in: "path",
      schema: z.string().min(1),
      description: "The user's id.",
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
  description: "Find the store user who owns a public signing key.",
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
