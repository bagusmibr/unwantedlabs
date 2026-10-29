// Hanya untuk route handler — mengimpor firebase-admin.
import { getAdminDb } from "@/lib/firebase-admin";
import { readBoosting, type BoostingPricing } from "@/lib/boosting";

const COL = "config";
const DOC = "boosting";

/** Cache singkat per instance supaya halaman publik tidak membaca Firestore
 *  di setiap kunjungan. Penyimpanan admin langsung memperbarui cache ini. */
const MEMO_MS = 30_000;
let memo: { at: number; value: BoostingPricing } | null = null;

export async function getBoosting(opts: { fresh?: boolean } = {}): Promise<BoostingPricing> {
  if (!opts.fresh && memo && Date.now() - memo.at < MEMO_MS) return memo.value;
  const db = await getAdminDb();
  const snap = await db.collection(COL).doc(DOC).get();
  // Dokumen belum ada → harga default dari pricelist
  const value = readBoosting(snap.exists ? snap.data() : null);
  memo = { at: Date.now(), value };
  return value;
}

export async function setBoosting(body: unknown, by: string): Promise<BoostingPricing> {
  const clean = readBoosting(body);
  const db = await getAdminDb();
  await db.collection(COL).doc(DOC).set({ ...clean, updatedAt: new Date(), updatedBy: by });
  memo = { at: Date.now(), value: clean };
  return clean;
}
