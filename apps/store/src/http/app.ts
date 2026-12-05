import { sql } from "drizzle-orm";
import { Hono } from "hono";
import { bundleUploadRoutes } from "../bundles/bundle-upload.js";
import { bundleLifecycleRoutes } from "../bundles/bundle-lifecycle.js";
import { bundlesRoutes } from "../bundles/bundles.js";
import { registerAccountRoutes, type AccountOptions } from "../auth/accounts.js";
import { avatarRoutes } from "../auth/avatars.js";
import type { StoreDatabase } from "../db/database.js";

export function createApp(database: StoreDatabase, options: AccountOptions = {}) {
  const api = new Hono();
  api.onError((error, context) => {
    console.error("Store API request failed.", error);
    return context.json(
      { error: { code: "internal_error", message: "The request could not be completed." } },
      500,
    );
  });
  api.notFound((context) =>
    context.json(
      { error: { code: "not_found", message: "The requested resource does not exist." } },
      404,
    ),
  );
  registerAccountRoutes(api, database, options);

  return new Hono()
    .use("/v1/*", async (context, next) => {
      const origin = context.req.header("origin");
      const allowed = origin !== undefined && (options.allowedOrigins ?? []).includes(origin);
      if (origin && !allowed) {
        return context.json(
          { error: { code: "origin_not_allowed", message: "This origin is not allowed." } },
          403,
        );
      }
      if (allowed) {
        context.header("Access-Control-Allow-Origin", origin);
        context.header("Access-Control-Allow-Credentials", "true");
        context.header("Vary", "Origin");
      }
      if (context.req.method === "OPTIONS") {
        if (!allowed) {
          return context.json(
            { error: { code: "origin_not_allowed", message: "This origin is not allowed." } },
            403,
          );
        }
        context.header("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
        context.header(
          "Access-Control-Allow-Headers",
          "Content-Type, Authorization, X-Store-Request",
        );
        context.header("Access-Control-Max-Age", "600");
        return context.body(null, 204);
      }
      const hasBearerToken = /^Bearer\s+\S+$/i.test(context.req.header("authorization") ?? "");
      // See docs/adr/0003-store-accepts-mutations-without-origin.md.
      // Browsers send Origin with every cross-site mutation and cannot add the custom header
      // without a preflight, which an unknown origin fails. A request without Origin therefore
      // comes from a client outside a browser (the CLI signing in), and only needs the header.
      const trusted = allowed || origin === undefined;
      if (
        !["GET", "HEAD"].includes(context.req.method) &&
        !hasBearerToken &&
        (!trusted || context.req.header("x-store-request") !== "1")
      ) {
        return context.json(
          { error: { code: "csrf_rejected", message: "Origin and request header are required." } },
          403,
        );
      }
      await next();
    })
    .route("/v1", api)
    .get("/health", (context) => {
      try {
        database.run(sql`SELECT 1`);
        return context.json({ status: "healthy" });
      } catch {
        return context.json({ status: "unhealthy" }, 503);
      }
    })
    .route("/v1", avatarRoutes(database, options))
    .route("/v1", bundlesRoutes(database))
    .route("/v1", bundleLifecycleRoutes(database, options))
    .route("/v1", bundleUploadRoutes(database, options));
}

export type AppType = ReturnType<typeof createApp>;
export type { ErrorCode } from "./errors.js";
