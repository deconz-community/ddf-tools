import { z } from "zod";
import { defineEndpoint } from "../../core/endpoint.js";

export const get = defineEndpoint({
  method: "GET",
  // Served at the store's root, outside the versioned API.
  path: "/health",
  category: "Health",
  destructive: false,
  description: "Check that the store is up and can reach its database.",
  params: {},
  response: { type: "json", schema: z.object({ status: z.enum(["healthy", "unhealthy"]) }) },
});
