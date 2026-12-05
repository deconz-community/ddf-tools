import { z } from "zod";
import { defineEndpoint } from "../../core/endpoint.js";

export const generate = defineEndpoint({
  method: "POST",
  path: "/v1/ddf-uuids",
  category: "DDF UUIDs",
  destructive: false,
  description:
    "Reserve new DDF UUIDs for the account. A UUID not used by an uploaded bundle before `expire_at` is released.",
  params: {
    count: {
      in: "body",
      schema: z.number().int().min(1).max(100),
      description: "How many UUIDs to generate, from 1 to 100.",
      sample: 1,
    },
  },
  response: {
    type: "json",
    schema: z.object({ uuids: z.array(z.string()), expire_at: z.string() }),
  },
});
