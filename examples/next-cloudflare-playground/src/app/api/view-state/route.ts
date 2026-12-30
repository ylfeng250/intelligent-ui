import { NextRequest, NextResponse } from "next/server";

const store = new Map<string, Record<string, unknown>>();

export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id") ?? "";
  return NextResponse.json({ id, state: store.get(id) ?? {} });
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { id?: string; state?: Record<string, unknown> };
    if (body.id) store.set(body.id, body.state ?? {});
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }
}
