import { z } from "zod";

export const syncOpSchema = z.object({
  opId: z.string().min(1).max(128),
  entityType: z.enum([
    "page",
    "page_document",
    "popup_document",
    "database",
    "database_property",
    "database_view",
    "database_relation",
    "page_version",
    "move_blocks",
  ]),
  entityId: z.string().min(1).max(128),
  opType: z.string().min(1).max(64),
  baseVersion: z.number().int().nonnegative().optional(),
  baseDoc: z.any().optional(),
  baseMeta: z.record(z.string(), z.any()).optional(),
  payload: z.record(z.string(), z.any()),
  createdAt: z.union([z.string(), z.number()]).optional(),
});

export const syncBatchSchema = z.object({
  ops: z.array(syncOpSchema).min(1).max(100),
  tabId: z.string().max(128).optional(),
});
