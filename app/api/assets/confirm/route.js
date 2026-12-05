import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth/session.js";
import { getPrisma } from "@/lib/db/prisma.js";
import { checkRateLimit, getClientIp } from "@/lib/security/rateLimit.js";
import { getMaxUploadSizeBytes } from "@/lib/storage/config.js";
import {
  detectImageMimeFromBytes,
  isPathOwnedByUser,
  isValidUuid,
} from "@/lib/storage/validation.js";
import {
  getStorageBucket,
  getSupabaseAdmin,
} from "@/lib/storage/supabase.js";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

const confirmSchema = z.object({
  assetId: z.string().min(1).max(128),
  kind: z.enum(["image", "file"]).optional().default("image"),
  checksum: z.string().max(128).optional().nullable(),
  width: z.number().int().positive().optional().nullable(),
  height: z.number().int().positive().optional().nullable(),
});

export async function POST(request) {
  const { user, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  const rl = await checkRateLimit({
    key: `asset-confirm:${user.id}:${getClientIp(request)}`,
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
  const parsed = confirmSchema.safeParse(body);
  if (!parsed.success || !isValidUuid(parsed.data.assetId)) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const prisma = getPrisma();
  const existing = await prisma.asset.findFirst({
    where: { id: parsed.data.assetId, ownerId: user.id },
  });
  if (!existing) {
    return NextResponse.json(
      { error: "NOT_FOUND" },
      { status: 404, headers: NO_STORE_HEADERS },
    );
  }

  if (!isPathOwnedByUser(existing.storagePath, user.id, existing.id)) {
    return NextResponse.json(
      { error: "FORBIDDEN" },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return NextResponse.json(
      { error: "SUPABASE_STORAGE_NOT_CONFIGURED" },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  const bucket = getStorageBucket();
  const { data: blobData, error: dlErr } = await supabase.storage
    .from(bucket)
    .download(existing.storagePath);

  if (dlErr || !blobData) {
    await prisma.asset.delete({ where: { id: existing.id } }).catch(() => {});
    return NextResponse.json(
      { error: "OBJECT_NOT_FOUND" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const bytes = new Uint8Array(await blobData.arrayBuffer());
  const maxBytes = getMaxUploadSizeBytes();
  if (bytes.byteLength === 0 || bytes.byteLength > maxBytes) {
    await supabase.storage.from(bucket).remove([existing.storagePath]).catch(() => {});
    await prisma.asset.delete({ where: { id: existing.id } }).catch(() => {});
    return NextResponse.json(
      { error: "FILE_TOO_LARGE", maxBytes },
      { status: 413, headers: NO_STORE_HEADERS },
    );
  }

  // Server-side magic-byte inspection: strict image check for images; block active HTML/SVG for files
  const detectedMime = detectImageMimeFromBytes(bytes);
  if (parsed.data.kind === "image" && !detectedMime) {
    await supabase.storage.from(bucket).remove([existing.storagePath]).catch(() => {});
    await prisma.asset.delete({ where: { id: existing.id } }).catch(() => {});
    return NextResponse.json(
      { error: "INVALID_IMAGE_CONTENT" },
      { status: 415, headers: NO_STORE_HEADERS },
    );
  }

  const asset = await prisma.asset.update({
    where: { id: existing.id },
    data: {
      status: "ready",
      mimeType: detectedMime || existing.mimeType,
      size: bytes.byteLength,
      checksum: parsed.data.checksum ?? existing.checksum,
      width: parsed.data.width ?? existing.width,
      height: parsed.data.height ?? existing.height,
    },
  });

  return NextResponse.json({ ok: true, asset }, { headers: NO_STORE_HEADERS });
}
