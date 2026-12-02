import { z } from "zod";
import { defineEndpoint } from "../../core/endpoint.js";

const category = "Avatars";

export const get = defineEndpoint({
  method: "GET",
  path: "/v1/avatars/:id",
  category,
  destructive: false,
  internal: true,
  description:
    "Download a user's avatar (PNG or JPEG). The URL is public: pass it to `client.url` to show the image.",
  params: {
    id: {
      in: "path",
      schema: z.string().min(1),
      description: "The user's id.",
      knownParam: "user/id",
    },
  },
  response: { type: "blob" },
});

export const upload = defineEndpoint({
  method: "POST",
  path: "/v1/me/avatar",
  category,
  destructive: false,
  internal: true,
  description:
    "Set the signed-in account's avatar: a square PNG or JPEG image. It replaces the previous one.",
  params: {
    file: {
      in: "form",
      schema: z.instanceof(Blob),
      description: "The image file.",
    },
  },
  response: {
    type: "json",
    schema: z.object({ id: z.string(), content_type: z.enum(["image/png", "image/jpeg"]) }),
  },
});

const remove = defineEndpoint({
  method: "DELETE",
  path: "/v1/me/avatar",
  category,
  destructive: false,
  internal: true,
  description: "Remove the signed-in account's avatar.",
  params: {},
  response: { type: "empty" },
});

export { remove as delete };
