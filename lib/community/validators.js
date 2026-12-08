import { z } from "zod";
import { isValidUsername } from "@/lib/community/username.js";

export const accountPrivacySchema = z.enum(["SOLO", "PRIVATE", "PUBLIC"]);
export const contentPrivacySchema = z.enum(["PRIVATE", "UNLISTED_LINK", "PUBLIC"]);
export const shareTargetTypeSchema = z.enum(["PAGE", "BLOCK"]);

export const createOrUpdateShareSchema = z.object({
  pageId: z.string().min(1).max(120),
  targetType: shareTargetTypeSchema.default("PAGE"),
  blockId: z.string().min(1).max(120).optional().nullable(),
  titleOverride: z.string().trim().max(180).optional().nullable(),
  privacy: contentPrivacySchema.default("UNLISTED_LINK"),
  allowDuplicate: z.boolean().default(true),
  publishToCommunity: z.boolean().default(false),
  caption: z.string().trim().max(2000).optional(),
  tags: z.array(z.string().trim().min(1).max(32)).max(6).optional(),
});

export const patchShareSchema = z.object({
  isActive: z.boolean().optional(),
  allowDuplicate: z.boolean().optional(),
  privacy: contentPrivacySchema.optional(),
  titleOverride: z.string().trim().max(180).optional().nullable(),
  regenerateToken: z.boolean().optional(),
});

export const createPostSchema = z
  .object({
    type: z.enum(["TEXT_POST", "SHARED_PAGE", "SHARED_BLOCK"]).default("TEXT_POST"),
    title: z.string().trim().max(180).optional().nullable(),
    caption: z.string().trim().max(2000).default(""),
    tags: z.array(z.string().trim().min(1).max(32)).max(6).default([]),
    pageId: z.string().min(1).max(120).optional().nullable(),
    blockId: z.string().min(1).max(120).optional().nullable(),
    allowDuplicate: z.boolean().default(true),
  })
  .superRefine((data, ctx) => {
    if (data.type === "TEXT_POST" && data.caption.trim().length < 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["caption"],
        message: "CAPTION_REQUIRED",
      });
    }
    if ((data.type === "SHARED_PAGE" || data.type === "SHARED_BLOCK") && !data.pageId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["pageId"],
        message: "PAGE_ID_REQUIRED",
      });
    }
    if (data.type === "SHARED_BLOCK" && !data.blockId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["blockId"],
        message: "BLOCK_ID_REQUIRED",
      });
    }
  });

export const rateSchema = z
  .object({
    postId: z.string().min(1).max(120).optional().nullable(),
    shareLinkId: z.string().min(1).max(120).optional().nullable(),
    stars: z.number().int().min(1).max(5),
  })
  .refine((d) => Boolean(d.postId || d.shareLinkId), {
    message: "TARGET_REQUIRED",
  });

export const bookmarkToggleSchema = z
  .object({
    postId: z.string().min(1).max(120).optional().nullable(),
    shareLinkId: z.string().min(1).max(120).optional().nullable(),
  })
  .refine((d) => Boolean(d.postId || d.shareLinkId), {
    message: "TARGET_REQUIRED",
  });

export const followActionSchema = z.object({
  targetUserId: z.string().min(1).max(120),
});

export const followDecisionSchema = z.object({
  action: z.enum(["ACCEPT", "REJECT"]),
});

export const updateProfileSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  username: z
    .string()
    .trim()
    .refine((v) => isValidUsername(v), { message: "INVALID_USERNAME" })
    .optional(),
  bio: z.string().trim().max(240).optional().nullable(),
  accountPrivacy: accountPrivacySchema.optional(),
  image: z.string().max(120).optional().nullable(),
});

export const trackViewSchema = z.object({
  targetType: z.enum(["PROFILE", "POST", "SHARE_LINK"]),
  targetId: z.string().min(1).max(120),
});

export const sendMessageSchema = z
  .object({
    recipientId: z.string().min(1).max(120).optional(),
    conversationId: z.string().min(1).max(120).optional(),
    body: z.string().trim().max(2000).default(""),
    shareLinkId: z.string().min(1).max(120).optional().nullable(),
  })
  .refine((d) => Boolean(d.recipientId || d.conversationId), {
    message: "RECIPIENT_OR_CONVERSATION_REQUIRED",
  })
  .refine((d) => d.body.trim().length > 0 || Boolean(d.shareLinkId), {
    message: "EMPTY_MESSAGE",
  });

export const markNotificationsReadSchema = z.object({
  ids: z.array(z.string().min(1).max(120)).max(100).optional(),
  markAll: z.boolean().optional(),
  isRead: z.boolean().optional(),
  includeMessages: z.boolean().optional(),
  scope: z.enum(["notifications", "messages", "all"]).optional(),
});

export const deleteNotificationsSchema = z
  .object({
    id: z.string().min(1).max(120).optional(),
    ids: z.array(z.string().min(1).max(120)).max(100).optional(),
    clearRead: z.boolean().optional(),
  })
  .refine((d) => Boolean(d.id || (d.ids && d.ids.length > 0) || d.clearRead), {
    message: "DELETE_TARGET_REQUIRED",
  });
