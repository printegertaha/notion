import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth/session.js";
import { getPrisma } from "@/lib/db/prisma.js";
import { checkRateLimit, getClientIp } from "@/lib/security/rateLimit.js";
import {
  getMaxUploadSizeBytes,
  sanitizeFilename,
} from "@/lib/storage/config.js";
import {
  ALLOWED_BUCKET_IMAGE_MIMES,
  buildUserAssetPath,
  isValidUuid,
} from "@/lib/storage/validation.js";
import {
  getStorageBucket,
  getSupabaseAdmin,
} from "@/lib/storage/supabase.js";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

const requestSchema = z.object({
  assetId: z.string().min(1).max(128).optional(),
  kind: z.enum(["image", "file"]).optional().default("image"),
  fileName: z.string().min(1).max(255),
  mimeType: z.string().min(1).max(128),
  size: z.number().int().positive(),
  checksum: z.string().max(128).optional().nullable(),
  width: z.number().int().positive().nullable().optional(),
  height: z.number().int().positive().nullable().optional(),
});

export async function POST(request) {
  const { user, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  const rl = await checkRateLimit({
    key: `upload:${user.id}:${getClientIp(request)}`,
    maxRequests: 60,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      { status: 429, headers: NO_STORE_HEADERS },
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", details: parsed.error.flatten() },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const assetId = parsed.data.assetId || crypto.randomUUID();
  if (!isValidUuid(assetId)) {
    return NextResponse.json(
      { error: "INVALID_ASSET_ID" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const maxBytes = getMaxUploadSizeBytes();
  if (parsed.data.size > maxBytes) {
    return NextResponse.json(
      { error: "FILE_TOO_LARGE", maxBytes },
      { status: 413, headers: NO_STORE_HEADERS },
    );
  }

  const normalizedMime = parsed.data.mimeType.trim().toLowerCase();
  if (parsed.data.kind === "image" && !ALLOWED_BUCKET_IMAGE_MIMES.has(normalizedMime)) {
    return NextResponse.json(
      { error: "UNSUPPORTED_MIME_TYPE" },
      { status: 415, headers: NO_STORE_HEADERS },
    );
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return NextResponse.json(
      { error: "SUPABASE_STORAGE_NOT_CONFIGURED" },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  const prisma = getPrisma();
  // Anti-IDOR: reject if assetId already exists under another owner
  const existingAsset = await prisma.asset.findUnique({
    where: { id: assetId },
    select: { id: true, ownerId: true },
  });
  if (existingAsset && existingAsset.ownerId !== user.id) {
    return NextResponse.json(
      { error: "FORBIDDEN" },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }

  const safeName = sanitizeFilename(parsed.data.fileName);
  const storagePath = buildUserAssetPath(user.id, assetId, safeName);
  const bucket = getStorageBucket();

  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUploadUrl(storagePath);

  if (error || !data?.signedUrl) {
    return NextResponse.json(
      { error: "SIGNED_UPLOAD_URL_FAILED" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }

  const asset = existingAsset
    ? await prisma.asset.update({
        where: { id: assetId },
        data: {
          storagePath,
          mimeType: normalizedMime,
          originalName: safeName,
          size: parsed.data.size,
          checksum: parsed.data.checksum || null,
          width: parsed.data.width ?? null,
          height: parsed.data.height ?? null,
          status: "pending",
        },
      })
    : await prisma.asset.create({
        data: {
          id: assetId,
          ownerId: user.id,
          storagePath,
          mimeType: normalizedMime,
          originalName: safeName,
          size: parsed.data.size,
          checksum: parsed.data.checksum || null,
          width: parsed.data.width ?? null,
          height: parsed.data.height ?? null,
          status: "pending",
        },
      });

  return NextResponse.json(
    {
      assetId,
      storagePath,
      signedUrl: data.signedUrl,
      token: data.token || null,
      asset,
    },
    { headers: NO_STORE_HEADERS },
  );
}
