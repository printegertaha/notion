import { NextResponse } from "next/server";
import { toNextJsHandler } from "better-auth/next-js";
import { getAuth } from "@/lib/auth/auth.js";

function unconfiguredResponse() {
  return NextResponse.json(
    { error: "DATABASE_NOT_CONFIGURED" },
    { status: 503 },
  );
}

export async function GET(request, context) {
  const auth = getAuth();
  if (!auth) return unconfiguredResponse();
  const handler = toNextJsHandler(auth);
  return handler.GET(request, context);
}

export async function POST(request, context) {
  const auth = getAuth();
  if (!auth) return unconfiguredResponse();
  const handler = toNextJsHandler(auth);
  return handler.POST(request, context);
}
