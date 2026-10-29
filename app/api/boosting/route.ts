import { NextResponse } from "next/server";
import { getBoosting } from "@/lib/boosting-server";
import { DEFAULT_BOOSTING } from "@/lib/boosting";

/** Harga boosting publik untuk halaman /boosting. */
export async function GET() {
  try {
    return NextResponse.json({ ok: true, data: await getBoosting() });
  } catch (e) {
    // Database tidak terjangkau: tetap tampilkan harga pricelist supaya
    // halaman tidak kosong.
    console.error("boosting GET error:", e);
    return NextResponse.json({ ok: true, data: DEFAULT_BOOSTING, fallback: true });
  }
}
