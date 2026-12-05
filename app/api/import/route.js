import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session.js";
import { checkRateLimit, getClientIp } from "@/lib/security/rateLimit.js";
import { getMaxUploadSizeBytes } from "@/lib/storage/config.js";
import {
  importHtmlToTiptap,
  importMarkdownToTiptap,
} from "@/lib/importExport/markdownImporter.js";
import {
  importDocxBuffer,
  importPdfBuffer,
  importPlainTextToTiptap,
  importZipBuffer,
  parseCsvToDatabasePayload,
} from "@/lib/importExport/importers.js";

export async function POST(request) {
  const { user, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  const rl = await checkRateLimit({
    key: `import:${user.id}:${getClientIp(request)}`,
    maxRequests: 30,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return NextResponse.json({ error: "RATE_LIMITED" }, { status: 429 });
  }

  const formData = await request.formData().catch(() => null);
  const file = formData?.get("file");
  if (!file || typeof file.arrayBuffer !== "function") {
    return NextResponse.json({ error: "FILE_REQUIRED" }, { status: 400 });
  }

  const maxBytes = getMaxUploadSizeBytes();
  if (file.size > maxBytes) {
    return NextResponse.json({ error: "FILE_TOO_LARGE", maxBytes }, { status: 413 });
  }

  const name = String(file.name || "import").toLowerCase();
  const buffer = Buffer.from(await file.arrayBuffer());

  try {
    if (name.endsWith(".md") || name.endsWith(".markdown")) {
      const res = importMarkdownToTiptap(buffer.toString("utf8"));
      return NextResponse.json({
        kind: "page",
        title: res.suggestedTitle || file.name.replace(/\.(md|markdown)$/i, ""),
        documentJson: res.documentJson,
        importReport: res.importReport,
      });
    }
    if (name.endsWith(".txt")) {
      const res = importPlainTextToTiptap(buffer.toString("utf8"));
      return NextResponse.json({
        kind: "page",
        title: file.name.replace(/\.txt$/i, ""),
        documentJson: res.documentJson,
        importReport: res.importReport,
      });
    }
    if (name.endsWith(".html") || name.endsWith(".htm")) {
      const res = importHtmlToTiptap(buffer.toString("utf8"));
      return NextResponse.json({
        kind: "page",
        title: file.name.replace(/\.html?$/i, ""),
        documentJson: res.documentJson,
        importReport: res.importReport,
      });
    }
    if (name.endsWith(".csv")) {
      const payload = parseCsvToDatabasePayload(
        buffer.toString("utf8"),
        file.name.replace(/\.csv$/i, ""),
      );
      return NextResponse.json({ kind: "database", ...payload });
    }
    if (name.endsWith(".docx")) {
      const res = await importDocxBuffer(buffer, file.name);
      return NextResponse.json({ kind: "page", ...res });
    }
    if (name.endsWith(".pdf")) {
      const res = await importPdfBuffer(buffer, file.name);
      return NextResponse.json({ kind: "page", ...res });
    }
    if (name.endsWith(".zip")) {
      const res = await importZipBuffer(buffer, user.id);
      return NextResponse.json(res);
    }

    return NextResponse.json({ error: "UNSUPPORTED_FILE_FORMAT" }, { status: 415 });
  } catch (err) {
    return NextResponse.json(
      { error: err?.message || "IMPORT_FAILED" },
      { status: 400 },
    );
  }
}
