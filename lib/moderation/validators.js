import { z } from "zod";
import { MAX_ISSUE_IMAGES } from "@/lib/moderation/constants.js";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const createIssueSchema = z.object({
  title: z
    .string()
    .trim()
    .min(3, "اكتب عنواناً مختصراً للمشكلة (3 أحرف على الأقل)")
    .max(180, "العنوان طويل جداً (الحد الأقصى 180 حرفاً)"),
  description: z
    .string()
    .trim()
    .min(5, "اشرح المشكلة بوضوح (5 أحرف على الأقل)")
    .max(5000, "الوصف طويل جداً (الحد الأقصى 5000 حرف)"),
  assetIds: z
    .array(z.string().regex(UUID_REGEX, "معرّف صورة غير صالح"))
    .max(MAX_ISSUE_IMAGES, `الحد الأقصى للصور هو ${MAX_ISSUE_IMAGES} صور`)
    .optional()
    .default([]),
});

export const updateIssueStatusSchema = z.object({
  status: z.enum(["OPEN", "RESOLVED"]),
  resolutionNote: z.string().trim().max(1000).optional().nullable(),
});

export const createCommentSchema = z
  .object({
    postId: z.string().min(1).max(80).optional().nullable(),
    issueId: z.string().min(1).max(80).optional().nullable(),
    parentId: z.string().min(1).max(80).optional().nullable(),
    body: z
      .string()
      .trim()
      .min(1, "اكتب تعليقك أولاً")
      .max(2000, "التعليق طويل جداً"),
  })
  .refine((d) => Boolean(d.postId) !== Boolean(d.issueId), {
    message: "يجب تحديد منشور واحد أو مشكلة واحدة فقط",
  });

export const updateCommentSchema = z.object({
  body: z
    .string()
    .trim()
    .min(1, "اكتب نص التعليق أولاً")
    .max(2000, "التعليق طويل جداً"),
});

export const createContentReportSchema = z
  .object({
    targetType: z.enum(["COMMENT", "POST"]),
    commentId: z.string().min(1).max(80).optional().nullable(),
    postId: z.string().min(1).max(80).optional().nullable(),
    reason: z.enum(["SPAM", "ABUSE", "HARASSMENT", "MISINFORMATION", "OTHER"]),
    details: z.string().trim().max(1000).optional().nullable(),
  })
  .refine(
    (d) =>
      (d.targetType === "COMMENT" && Boolean(d.commentId) && !d.postId) ||
      (d.targetType === "POST" && Boolean(d.postId) && !d.commentId),
    {
      message: "يجب تحديد معرّف التعليق أو المنشور بشكل صحيح",
    },
  );

export const updateContentReportSchema = z.object({
  status: z.enum(["PENDING", "REVIEWED", "RESOLVED", "DISMISSED"]),
  reviewNote: z.string().trim().max(500).optional().nullable(),
});

export const createRestrictionSchema = z.object({
  type: z.enum(["FULL_MEDIA_BAN", "MEDIA_READ_ONLY", "POST_BAN", "ISSUE_BAN"]),
  durationKey: z
    .enum(["1h", "6h", "12h", "24h", "3d", "7d", "14d", "30d", "90d", "custom", "permanent"])
    .default("24h"),
  customHours: z.coerce.number().min(0).max(87600).optional().nullable(),
  customDays: z.coerce.number().min(0).max(3650).optional().nullable(),
  customExpiresAt: z.string().max(64).optional().nullable(),
  reason: z.string().trim().max(500).optional().nullable(),
});

export const accountActionSchema = z.object({
  action: z.enum([
    "WIPE_MEDIA_DATA",
    "DELETE_FROM_MEDIA",
    "DELETE_ACCOUNT_COMPLETELY",
  ]),
  reason: z.string().trim().max(500).optional().nullable(),
});

export const setUserRoleSchema = z.object({
  role: z.enum(["USER", "MODERATOR"]),
});

export const banDeviceSchema = z.object({
  deviceKey: z.string().trim().min(6).max(120),
  durationKey: z
    .enum(["1h", "6h", "12h", "24h", "3d", "7d", "14d", "30d", "90d", "custom", "permanent"])
    .default("permanent"),
  customHours: z.coerce.number().min(0).max(87600).optional().nullable(),
  customDays: z.coerce.number().min(0).max(3650).optional().nullable(),
  customExpiresAt: z.string().max(64).optional().nullable(),
  reason: z.string().trim().max(500).optional().nullable(),
  sourceUserId: z.string().max(120).optional().nullable(),
});
