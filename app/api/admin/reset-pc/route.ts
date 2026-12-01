import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getAdminDb, isUnlimitedDevices } from "@/lib/firebase-admin";

async function clearUserDevices(
  userRef: FirebaseFirestore.DocumentReference,
  adminEmail: string,
  now: Date
) {
  // Hapus perangkat terdaftar sekaligus riwayat percobaan PC lain.
  for (const sub of ["devices", "deviceAttempts"]) {
    const snap = await userRef.collection(sub).get();
    if (!snap.empty) await Promise.all(snap.docs.map((d) => d.ref.delete()));
  }

  // Ringkasan di dokumen user harus ikut dikosongkan, kalau tidak panel
  // masih menampilkan IP lama sampai user itu login lagi.
  await userRef.set(
    { deviceCount: 0, attemptCount: 0, devices: [], pcResetAt: now, pcResetBy: adminEmail },
    { merge: true }
  );
}

export async function POST(req: NextRequest) {
  const admin = await requireAdmin(req);
  if (!admin) return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });

  try {
    const body = await req.json().catch(() => ({}));
    const adminDb = await getAdminDb();
    const adminEmail = admin.email || "admin";
    const now = new Date();

    if (body?.all === true) {
      const snap = await adminDb.collection("users").get();
      const targets = snap.docs.filter((doc) => {
        const email = typeof doc.data().email === "string" ? doc.data().email : null;
        return !isUnlimitedDevices(email);
      });

      for (let i = 0; i < targets.length; i += 25) {
        const chunk = targets.slice(i, i + 25);
        await Promise.all(chunk.map((doc) => clearUserDevices(doc.ref, adminEmail, now)));
      }

      return NextResponse.json({ ok: true, resetCount: targets.length });
    }

    const uid = body?.uid;
    if (typeof uid !== "string" || !uid) {
      return NextResponse.json({ ok: false, error: "UID tidak valid" }, { status: 400 });
    }

    await clearUserDevices(adminDb.collection("users").doc(uid), adminEmail, now);

    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("admin/reset-pc error:", e);
    return NextResponse.json({ ok: false, error: "Gagal reset PC" }, { status: 500 });
  }
}
