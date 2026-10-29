/**
 * Data & logika layanan Boosting (Valorant). Dipakai bersama oleh halaman
 * /boosting, route API, dan panel admin. Berkas route.ts tidak boleh
 * mengekspor nilai selain handler HTTP, jadi semuanya tinggal di sini.
 *
 * Harga dalam USD per region, sama persis dengan pricelist awal
 * (DEFAULT_BOOSTING). Admin bisa mengubahnya dari tab "Boosting"; nilai yang
 * belum pernah disimpan selalu jatuh kembali ke default ini.
 */

/** Kategori game di halaman /boosting. `soon` = tampil sebagai "Coming soon"
 *  (belum ada harga / order). Ubah ke `live` saat layanannya siap. */
export const GAMES = [
  { id: "valorant", name: "Valorant", status: "live" },
  { id: "cs2", name: "Counter-Strike 2", status: "soon" },
] as const;
export type GameId = (typeof GAMES)[number]["id"];
export const isGameId = (v: unknown): v is GameId => GAMES.some((g) => g.id === v);

export const REGIONS = ["na", "asia", "eu"] as const;
export type Region = (typeof REGIONS)[number];
export const REGION_LABEL: Record<Region, string> = { na: "NA", asia: "ASIA / OCE", eu: "EU" };

export type Price3 = Record<Region, number>;

export const TIERS = ["iron", "bronze", "silver", "gold", "platinum", "diamond", "ascendant", "immortal", "radiant"] as const;
export type Tier = (typeof TIERS)[number];
export const TIER_LABEL: Record<Tier, string> = {
  iron: "Iron", bronze: "Bronze", silver: "Silver", gold: "Gold", platinum: "Platinum",
  diamond: "Diamond", ascendant: "Ascendant", immortal: "Immortal", radiant: "Radiant",
};

export interface Rank { id: string; tier: Tier; div: number; label: string; icon: string }

/** 25 rank berurutan: Iron 1 … Immortal 3, Radiant. */
export const RANKS: Rank[] = TIERS.flatMap((tier): Rank[] =>
  tier === "radiant"
    ? [{ id: "radiant", tier, div: 0, label: "Radiant", icon: "/ranks/radiant.png" }]
    : [1, 2, 3].map((div) => ({
        id: `${tier}-${div}`,
        tier,
        div,
        label: `${TIER_LABEL[tier]} ${div}`,
        icon: `/ranks/${tier}-${div}.png`,
      })),
);
export const RANK_INDEX: Record<string, number> = Object.fromEntries(RANKS.map((r, i) => [r.id, i]));
export const rankById = (id: string) => RANKS[RANK_INDEX[id]];
export const tierIcon = (t: Tier) => (t === "radiant" ? "/ranks/radiant.png" : `/ranks/${t}-1.png`);

/** Single game wins: per tier, kecuali Immortal yang dihargai per divisi. */
export const SINGLE_KEYS = [
  "iron", "bronze", "silver", "gold", "platinum", "diamond", "ascendant",
  "immortal-1", "immortal-2", "immortal-3", "radiant",
] as const;
export type SingleKey = (typeof SINGLE_KEYS)[number];
export const singleLabel = (k: SingleKey) =>
  k.startsWith("immortal-") ? `Immortal ${k.slice(-1)}` : k === "radiant" ? "Radiant" : `${TIER_LABEL[k as Tier]} 1–3`;
export const singleIcon = (k: SingleKey) => (k.includes("-") ? `/ranks/${k}.png` : tierIcon(k as Tier));

export interface BoostPackage { from: string; to: string; price: Price3 }

export interface BoostingPricing {
  /** standard[i] = harga naik dari RANKS[i] ke RANKS[i+1] (24 langkah). */
  standard: Price3[];
  packages: BoostPackage[];
  placement: Record<Tier, Price3>;
  single: Record<SingleKey, Price3>;
  /** Server Discord: nama yang ditampilkan + link undangan. */
  discordName: string;
  discordUrl: string;
}

const p = (na: number, asia: number, eu: number): Price3 => ({ na, asia, eu });

export const DEFAULT_BOOSTING: BoostingPricing = {
  standard: [
    p(5, 4, 4), p(5, 4, 4), p(5, 4, 4),        // Iron 1→2, 2→3, 3→Bronze 1
    p(5, 4, 4), p(6, 4, 5), p(6, 4, 5),        // Bronze 1→2, 2→3, 3→Silver 1
    p(6, 4, 5), p(7, 5, 6), p(7, 5, 6),        // Silver
    p(9, 7, 9), p(9, 7, 9), p(9, 7, 9),        // Gold
    p(13, 10, 12), p(13, 10, 13), p(13, 10, 13), // Platinum
    p(16, 12, 16), p(18, 12, 18), p(20, 15, 20), // Diamond
    p(26, 19, 26), p(28, 20, 26), p(30, 22, 28), // Ascendant
    p(48, 32, 44), p(58, 40, 54), p(280, 210, 260), // Immortal 1→2, 2→3, 3→Radiant
  ],
  packages: [
    { from: "silver-1", to: "gold-1", price: p(20, 14, 17) },
    { from: "gold-1", to: "platinum-1", price: p(27, 21, 27) },
    { from: "platinum-1", to: "diamond-1", price: p(35, 30, 35) },
    { from: "diamond-1", to: "ascendant-1", price: p(48, 39, 50) },
    { from: "ascendant-1", to: "immortal-1", price: p(80, 61, 80) },
    { from: "immortal-1", to: "immortal-3", price: p(106, 72, 95) },
  ],
  placement: {
    iron: p(12, 10, 11), bronze: p(12, 10, 11), silver: p(15, 12, 14), gold: p(15, 12, 14),
    platinum: p(15, 12, 14), diamond: p(20, 15, 18), ascendant: p(28, 21, 25), immortal: p(30, 22, 27),
    radiant: p(35, 26, 31),
  },
  single: {
    iron: p(2, 1, 2), bronze: p(2, 1, 2), silver: p(2, 1, 2), gold: p(2, 1, 2), platinum: p(3, 2, 3),
    diamond: p(4, 3, 4), ascendant: p(7, 5, 6), "immortal-1": p(11, 9, 11), "immortal-2": p(12, 10, 12),
    "immortal-3": p(17, 13, 16), radiant: p(23, 17, 21),
  },
  discordName: "UNWANTED",
  discordUrl: "https://discord.gg/qvkaVucEBq",
};

// ── Validasi ──────────────────────────────────────────────────────────────

/** Hanya link undangan Discord resmi (https) yang diterima. */
export function safeDiscordUrl(v: unknown): string {
  const s = String(v ?? "").trim();
  return /^https:\/\/(discord\.gg|(www\.)?discord\.com\/invite)\/[\w-]{2,32}\/?$/i.test(s) ? s : "";
}

const num = (v: unknown, fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.min(100000, Math.round(n * 100) / 100) : fallback;
};
const readPrice = (raw: unknown, fb: Price3): Price3 => {
  const r = (raw ?? {}) as Record<string, unknown>;
  return { na: num(r.na, fb.na), asia: num(r.asia, fb.asia), eu: num(r.eu, fb.eu) };
};

/** Bentuk data yang selalu lengkap & aman dari input apa pun (DB / admin). */
export function readBoosting(raw: unknown): BoostingPricing {
  const r = (raw ?? {}) as Record<string, unknown>;
  const d = DEFAULT_BOOSTING;
  const std = Array.isArray(r.standard) ? r.standard : [];
  const pk = Array.isArray(r.packages) ? r.packages : d.packages;
  const pl = (r.placement ?? {}) as Record<string, unknown>;
  const sg = (r.single ?? {}) as Record<string, unknown>;
  return {
    standard: d.standard.map((fb, i) => readPrice(std[i], fb)),
    packages: pk
      .map((x) => {
        const o = (x ?? {}) as Record<string, unknown>;
        const from = String(o.from ?? ""), to = String(o.to ?? "");
        if (!(from in RANK_INDEX) || !(to in RANK_INDEX) || RANK_INDEX[to] <= RANK_INDEX[from]) return null;
        return { from, to, price: readPrice(o.price, p(0, 0, 0)) };
      })
      .filter((x): x is BoostPackage => !!x)
      .slice(0, 20),
    placement: Object.fromEntries(TIERS.map((t) => [t, readPrice(pl[t], d.placement[t])])) as Record<Tier, Price3>,
    single: Object.fromEntries(SINGLE_KEYS.map((k) => [k, readPrice(sg[k], d.single[k])])) as Record<SingleKey, Price3>,
    discordName: String(r.discordName ?? d.discordName).replace(/[<>]/g, "").trim().slice(0, 40) || d.discordName,
    discordUrl: safeDiscordUrl(r.discordUrl) || d.discordUrl,
  };
}

// ── Kalkulator ────────────────────────────────────────────────────────────

export interface Quote {
  total: number;
  /** Total bila semuanya dihitung per divisi (tanpa paket). */
  standardTotal: number;
  /** Bagian rute: per divisi atau paket. */
  legs: { from: string; to: string; price: number; pkg: boolean }[];
}

/**
 * Harga termurah dari rank `from` ke `to` di satu region: kombinasi langkah
 * per divisi dan paket (jalur terpendek di garis rank — 25 simpul).
 * Langkah atau paket berharga 0 dianggap "tidak tersedia".
 */
export function quote(data: BoostingPricing, from: string, to: string, region: Region): Quote | null {
  const a = RANK_INDEX[from], b = RANK_INDEX[to];
  if (a === undefined || b === undefined || b <= a) return null;
  const best: number[] = Array(RANKS.length).fill(Infinity);
  const prev: ({ i: number; pkg: boolean } | null)[] = Array(RANKS.length).fill(null);
  best[a] = 0;
  for (let i = a; i < b; i++) {
    if (!Number.isFinite(best[i])) continue;
    const s = data.standard[i]?.[region] ?? 0;
    if (s > 0 && best[i] + s < best[i + 1]) { best[i + 1] = best[i] + s; prev[i + 1] = { i, pkg: false }; }
    for (const pk of data.packages) {
      const f = RANK_INDEX[pk.from], t = RANK_INDEX[pk.to], v = pk.price[region];
      if (f !== i || t > b || !(v > 0)) continue;
      if (best[i] + v < best[t]) { best[t] = best[i] + v; prev[t] = { i, pkg: true }; }
    }
  }
  if (!Number.isFinite(best[b])) return null;
  const legs: Quote["legs"] = [];
  for (let k = b; k !== a; ) {
    const pv = prev[k]!;
    legs.unshift({ from: RANKS[pv.i].id, to: RANKS[k].id, price: Math.round((best[k] - best[pv.i]) * 100) / 100, pkg: pv.pkg });
    k = pv.i;
  }
  let standardTotal = 0;
  for (let i = a; i < b; i++) standardTotal += data.standard[i]?.[region] ?? 0;
  return { total: Math.round(best[b] * 100) / 100, standardTotal: Math.round(standardTotal * 100) / 100, legs };
}

export const usd = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
