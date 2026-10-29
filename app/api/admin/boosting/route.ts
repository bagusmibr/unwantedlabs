import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getBoosting, setBoosting } from "@/lib/boosting-server";

export async function GET(req: NextRequest) {
  const admin = await requireAdmin(req);
  if (!admin) return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
  try {
    return NextResponse.json({ ok: true, data: await getBoosting({ fresh: true }) });
  } catch (e) {
    console.error("admin boosting GET error:", e);
    return NextResponse.json({ ok: false, error: "Gagal membaca harga boosting" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const admin = await requireAdmin(req);
  if (!admin) return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
  let body: unknown;
  try { body = await req.json(); } catch {
    return NextResponse.json({ ok: false, error: "Body tidak sah" }, { status: 400 });
  }
  try {
    const data = await setBoosting(body, admin.email || "admin");
    return NextResponse.json({ ok: true, data });
  } catch (e) {
    console.error("admin boosting POST error:", e);
    return NextResponse.json({ ok: false, error: "Gagal simpan" }, { status: 500 });
  }
}
