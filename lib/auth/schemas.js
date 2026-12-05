import { z } from "zod";
import { resolveIdentifier } from "@/lib/auth/phone.js";

export const signupSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "NAME_REQUIRED")
      .max(100, "NAME_TOO_LONG"),
    identifier: z
      .string()
      .trim()
      .min(1, "IDENTIFIER_REQUIRED")
      .refine((val) => resolveIdentifier(val).type !== "invalid", {
        message: "INVALID_EMAIL_OR_EGYPTIAN_PHONE",
      }),
    password: z
      .string()
      .min(8, "PASSWORD_MIN_8")
      .max(128, "PASSWORD_MAX_128"),
    confirmPassword: z.string().min(1, "CONFIRM_PASSWORD_REQUIRED"),
  })
  .refine((data) => data.password === data.confirmPassword, {
    path: ["confirmPassword"],
    message: "PASSWORDS_DO_NOT_MATCH",
  });

export const loginSchema = z.object({
  identifier: z
    .string()
    .trim()
    .min(1, "IDENTIFIER_REQUIRED")
    .refine((val) => resolveIdentifier(val).type !== "invalid", {
      message: "INVALID_EMAIL_OR_EGYPTIAN_PHONE",
    }),
  password: z.string().min(1, "PASSWORD_REQUIRED"),
});

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "CURRENT_PASSWORD_REQUIRED"),
    newPassword: z
      .string()
      .min(8, "PASSWORD_MIN_8")
      .max(128, "PASSWORD_MAX_128"),
    confirmNewPassword: z.string().min(1, "CONFIRM_PASSWORD_REQUIRED"),
  })
  .refine((data) => data.newPassword === data.confirmNewPassword, {
    path: ["confirmNewPassword"],
    message: "PASSWORDS_DO_NOT_MATCH",
  });

export const userPreferencesSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  image: z.string().trim().max(512).nullable().optional(),
  preferredLang: z.enum(["ar", "en"]).optional(),
  preferredTheme: z.enum(["light", "dark", "system"]).optional(),
  editorAppearance: z
    .object({
      font: z.enum(["default", "serif", "mono"]).optional(),
      smallText: z.boolean().optional(),
      fullWidth: z.boolean().optional(),
    })
    .optional(),
});
