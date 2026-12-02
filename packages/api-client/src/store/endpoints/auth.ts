import { z } from "zod";
import { defineEndpoint } from "../../core/endpoint.js";
import { accountSchema } from "../schemas.js";

// Browser-session routes used by the toolbox. A store token cannot call them.
const category = "Authentication";

const email = {
  in: "body",
  schema: z.email(),
  description: "The account's email address.",
  sample: "user@example.com",
} as const;

const password = {
  in: "body",
  schema: z.string().min(8).max(128),
  description: "The account's password.",
} as const;

// At least 10 characters with an uppercase letter, a lowercase letter, a digit and a special character.
const newPassword = {
  in: "body",
  schema: z
    .string()
    .min(10)
    .max(128)
    .regex(/[A-Z]/)
    .regex(/[a-z]/)
    .regex(/[0-9]/)
    .regex(/[^A-Za-z0-9]/),
  description:
    "The new password: 10 to 128 characters with an uppercase letter, a lowercase letter, a digit and a special character.",
} as const;

const emailToken = {
  in: "body",
  schema: z.string().min(1).max(200),
  description: "The token received by email.",
} as const;

export const register = defineEndpoint({
  method: "POST",
  path: "/v1/auth/register",
  category,
  destructive: false,
  internal: true,
  description: "Create a store account. The store emails a verification link when SMTP is set up.",
  params: {
    email,
    password: newPassword,
    username: {
      in: "body",
      schema: z.string().trim().min(1).max(100),
      description: "The public username.",
      sample: "zehir",
    },
  },
  response: {
    type: "json",
    schema: z.object({
      user: z.object({ id: z.string(), email: z.string() }),
      verification_required: z.boolean(),
    }),
  },
});

export const verifyEmail = defineEndpoint({
  method: "POST",
  path: "/v1/auth/verify-email",
  category,
  destructive: false,
  internal: true,
  description: "Verify an account's email address with the token sent by email.",
  params: { token: emailToken },
  response: { type: "json", schema: z.object({ verified: z.literal(true) }) },
});

export const login = defineEndpoint({
  method: "POST",
  path: "/v1/auth/login",
  category,
  destructive: false,
  internal: true,
  description: "Sign in and open a browser session (cookie).",
  params: { email, password },
  response: { type: "json", schema: z.object({ user: accountSchema }) },
});

export const logout = defineEndpoint({
  method: "POST",
  path: "/v1/auth/logout",
  category,
  destructive: false,
  internal: true,
  description: "Close the browser session.",
  params: {},
  response: { type: "empty" },
});

export const requestPasswordReset = defineEndpoint({
  method: "POST",
  path: "/v1/auth/password-reset/request",
  category,
  destructive: false,
  internal: true,
  description: "Email a password reset link, if the account exists.",
  params: { email },
  response: { type: "json", schema: z.object({ requested: z.literal(true) }) },
});

export const confirmPasswordReset = defineEndpoint({
  method: "POST",
  path: "/v1/auth/password-reset/confirm",
  category,
  destructive: false,
  internal: true,
  description: "Set a new password with the token sent by email. Every session is closed.",
  params: { token: emailToken, password: newPassword },
  response: { type: "json", schema: z.object({ reset: z.literal(true) }) },
});
