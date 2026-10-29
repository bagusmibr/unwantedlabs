"use client";
import { useCallback, useEffect, useState } from "react";
import {
  DEFAULT_BOOSTING, RANKS, REGIONS, REGION_LABEL, SINGLE_KEYS, TIERS, TIER_LABEL,
  readBoosting, safeDiscordUrl, singleLabel, type BoostingPricing, type Price3, type Region,
} from "@/lib/boosting";
import styles from "./boosting-panel.module.css";

/** Tab "Boosting": semua harga halaman /boosting (USD per region). */
export default function BoostingPanel({ onToast }: { onToast: (msg: string, type: "success" | "error") => void }) {
  const [data, setData] = useState<BoostingPricing | null>(null);
  const [saved, setSaved] = useState("");
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await fetch("/api/admin/boosting").then((r) => r.json());
      if (!d?.ok) throw new Error();
      const v = readBoosting(d.data);
      setData(v);
      setSaved(JSON.stringify(v));
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }, []);
  useEffect(() => { void (async () => { await load(); })(); }, [load]);

  if (loadError && !data) {
    return <div className={styles.empty}>Harga boosting tidak bisa dimuat. <button type="button" className={styles.linkBtn} onClick={() => void load()}>Coba lagi</button></div>;
  }
  if (!data) return <div className={styles.empty}><div className="spinner" style={{ width: 14, height: 14 }} /> Memuat harga boosting</div>;

  const dirty = JSON.stringify(data) !== saved;

  async function save() {
    if (!data) return;
    setSaving(true);
    try {
      const r = await fetch("/api/admin/boosting", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      }).then((x) => x.json());
      if (!r?.ok) throw new Error(r?.error);
      const v = readBoosting(r.data);
      setData(v);
      setSaved(JSON.stringify(v));
      onToast("Harga boosting disimpan.", "success");
    } catch (e) {
      onToast((e as Error)?.message || "Gagal simpan harga boosting.", "error");
    }
    setSaving(false);
  }

  // Fungsi biasa (bukan komponen) supaya input tidak dibuat ulang setiap
  // render — kalau tidak, fokus hilang setiap kali satu angka diketik.
  /** Tiga input harga (NA / ASIA / EU) untuk satu baris. */
  const priceInputs = (value: Price3, onChange: (v: Price3) => void) => (
    <>
      {REGIONS.map((r: Region) => (
        <input
          key={r}
          className={`input ${styles.num}`}
          type="number"
          min={0}
          step="0.5"
          aria-label={REGION_LABEL[r]}
          value={value[r]}
          onChange={(e) => onChange({ ...value, [r]: Math.max(0, Number(e.target.value) || 0) })}
        />
      ))}
    </>
  );
  const headRow = (first: string) => (
    <div className={`${styles.row} ${styles.headRow}`}>
      <span>{first}</span>
      {REGIONS.map((r) => <span key={r}>{REGION_LABEL[r]} ($)</span>)}
    </div>
  );

  return (
    <div className={`${styles.wrap} animate-in`}>
      <div className={styles.bar}>
        <div>
          <div className={styles.title}>Harga Boosting (USD)</div>
          <div className={styles.sub}>Dipakai halaman /boosting. Nilai 0 = tidak tersedia (dilewati kalkulator).</div>
        </div>
        <div className={styles.barActions}>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => { setData(readBoosting(DEFAULT_BOOSTING)); onToast("Dikembalikan ke pricelist awal — tekan Simpan untuk menerapkan.", "success"); }}
          >
            Reset ke pricelist
          </button>
          <button type="button" className="btn" disabled={!dirty || saving} onClick={() => void save()}>
            {saving ? "Menyimpan…" : dirty ? "Simpan" : "Tersimpan"}
          </button>
        </div>
      </div>

      <section className={styles.section}>
        <div className={styles.secTitle}>Kontak</div>
        <div className={styles.contactGrid}>
          <label className="input-group">
            <span className="input-label">Nama server Discord</span>
            <input className="input" value={data.discordName} maxLength={40} onChange={(e) => setData({ ...data, discordName: e.target.value })} />
          </label>
          <label className="input-group">
            <span className="input-label">Link undangan Discord</span>
            <input
              className="input"
              value={data.discordUrl}
              maxLength={80}
              placeholder="https://discord.gg/…"
              onChange={(e) => setData({ ...data, discordUrl: e.target.value })}
            />
          </label>
        </div>
        {data.discordUrl && !safeDiscordUrl(data.discordUrl) && (
          <p className={styles.warn}>Link harus berupa undangan Discord (https://discord.gg/… atau https://discord.com/invite/…). Link tidak sah akan diganti link bawaan saat disimpan.</p>
        )}
        <p className={styles.note}>Nomor WhatsApp memakai nomor di tab Harga.</p>
      </section>

      <section className={styles.section}>
        <div className={styles.secTitle}>Paket Rank Boost</div>
        <div className={`${styles.row} ${styles.headRow} ${styles.pkgRow}`}>
          <span>Dari</span><span>Ke</span>
          {REGIONS.map((r) => <span key={r}>{REGION_LABEL[r]} ($)</span>)}
          <span />
        </div>
        {data.packages.map((pk, i) => {
          const setPk = (patch: Partial<typeof pk>) => {
            const next = data.packages.slice();
            next[i] = { ...pk, ...patch };
            setData({ ...data, packages: next });
          };
          return (
            <div key={i} className={`${styles.row} ${styles.pkgRow}`}>
              <select className="input" value={pk.from} onChange={(e) => setPk({ from: e.target.value })}>
                {RANKS.slice(0, -1).map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
              </select>
              <select className="input" value={pk.to} onChange={(e) => setPk({ to: e.target.value })}>
                {RANKS.slice(1).map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
              </select>
              {priceInputs(pk.price, (v) => setPk({ price: v }))}
              <button type="button" className={styles.del} aria-label="Hapus paket" onClick={() => setData({ ...data, packages: data.packages.filter((_, k) => k !== i) })}>×</button>
            </div>
          );
        })}
        <button
          type="button"
          className={styles.add}
          onClick={() => setData({ ...data, packages: [...data.packages, { from: "gold-1", to: "gold-3", price: { na: 0, asia: 0, eu: 0 } }] })}
        >
          + Tambah paket
        </button>
        <p className={styles.note}>Paket dengan rank tujuan yang tidak lebih tinggi dari rank awal diabaikan saat disimpan.</p>
      </section>

      <section className={styles.section}>
        <div className={styles.secTitle}>Standard Rank Boost (per divisi)</div>
        {headRow("Rank up")}
        {data.standard.map((pr, i) => (
          <div key={i} className={styles.row}>
            <span className={styles.lbl}>{RANKS[i].label} → {RANKS[i + 1].label}</span>
            {priceInputs(pr, (v) => { const s = data.standard.slice(); s[i] = v; setData({ ...data, standard: s }); })}
          </div>
        ))}
      </section>

      <div className={styles.two}>
        <section className={styles.section}>
          <div className={styles.secTitle}>Placement Matches (5 game)</div>
          {headRow("Rank")}
          {TIERS.map((t) => (
            <div key={t} className={styles.row}>
              <span className={styles.lbl}>{t === "radiant" ? "Radiant" : `${TIER_LABEL[t]} 1–3`}</span>
              {priceInputs(data.placement[t], (v) => setData({ ...data, placement: { ...data.placement, [t]: v } }))}
            </div>
          ))}
        </section>
        <section className={styles.section}>
          <div className={styles.secTitle}>Single Game Wins</div>
          {headRow("Rank")}
          {SINGLE_KEYS.map((k) => (
            <div key={k} className={styles.row}>
              <span className={styles.lbl}>{singleLabel(k)}</span>
              {priceInputs(data.single[k], (v) => setData({ ...data, single: { ...data.single, [k]: v } }))}
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}
