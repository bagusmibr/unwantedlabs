"use client";
import Image from "next/image";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import Navbar from "@/components/Navbar";
import WaIcon from "@/components/WaIcon";
import SplitText from "@/components/fx/SplitText";
import Scramble from "@/components/fx/Scramble";
import Tilt from "@/components/fx/Tilt";
import Magnetic from "@/components/fx/Magnetic";
import { Reveal, Stagger, StaggerItem } from "@/components/fx/Reveal";
import { useFxLevel } from "@/components/fx/useFxLevel";
import { useLang } from "@/lib/lang";
import {
  DEFAULT_BOOSTING, GAMES, isGameId, RANKS, RANK_INDEX, REGIONS, REGION_LABEL, SINGLE_KEYS, TIERS, TIER_LABEL,
  quote, rankById, singleIcon, singleLabel, tierIcon, usd,
  type BoostingPricing, type GameId, type Region,
} from "@/lib/boosting";
import RankOrbit from "./RankOrbit";
import Radar from "./Radar";
import styles from "./boosting.module.css";

// Three.js dimuat terpisah setelah halaman tampil.
const ParticleField = dynamic(() => import("@/components/fx/ParticleField"), { ssr: false });

const REGION_KEY = "ul_boost_region";

/** Ikon rank (PNG 200px dari paket ikon). */
function RankIcon({ id, src, size = 28, className }: { id?: string; src?: string; size?: number; className?: string }) {
  const s = src ?? (id ? rankById(id)?.icon : "");
  if (!s) return null;
  return <Image src={s} alt="" width={size} height={size} className={className} aria-hidden="true" />;
}

function DiscordIcon({ size = 16 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden="true">
      <path d="M20.317 4.37a19.79 19.79 0 00-4.885-1.515.074.074 0 00-.079.037c-.211.375-.445.865-.608 1.25a18.27 18.27 0 00-5.487 0 12.64 12.64 0 00-.617-1.25.077.077 0 00-.079-.037A19.74 19.74 0 003.677 4.37a.07.07 0 00-.032.028C.533 9.046-.319 13.58.099 18.058a.082.082 0 00.031.056 19.9 19.9 0 005.993 3.03.078.078 0 00.084-.028c.462-.63.873-1.295 1.226-1.994a.076.076 0 00-.042-.106 13.1 13.1 0 01-1.872-.892.077.077 0 01-.008-.128c.126-.094.252-.192.372-.291a.074.074 0 01.078-.01c3.928 1.793 8.18 1.793 12.061 0a.074.074 0 01.079.009c.12.099.246.198.373.292a.077.077 0 01-.007.128 12.3 12.3 0 01-1.873.891.077.077 0 00-.041.107c.36.698.772 1.363 1.225 1.993a.076.076 0 00.084.029 19.84 19.84 0 006.002-3.03.077.077 0 00.032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 00-.031-.029zM8.02 15.331c-1.183 0-2.157-1.086-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.095 2.157 2.42 0 1.332-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.086-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.095 2.157 2.42 0 1.332-.946 2.418-2.157 2.418z" />
    </svg>
  );
}

/** Ikon bidik sederhana untuk Counter-Strike 2 (bukan logo resmi). */
function CrosshairIcon({ size = 28 }: { size?: number }) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <circle cx="16" cy="16" r="9" />
      <path d="M16 2v8M16 22v8M2 16h8M22 16h8" strokeLinecap="round" />
      <circle cx="16" cy="16" r="1.6" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Angka harga yang "menggulung" halus ke nilai baru. */
function RollingPrice({ value, className }: { value: number; className?: string }) {
  const level = useFxLevel();
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    if (level === "off") { from.current = value; return; }
    const start = from.current, t0 = performance.now(), dur = 650;
    let raf = 0;
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / dur);
      const v = start + (value - start) * (1 - Math.pow(1 - p, 4));
      setShown(v);
      if (p < 1) raf = requestAnimationFrame(step); else from.current = value;
    };
    raf = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(raf); from.current = value; };
  }, [value, level]);
  const cur = level === "off" ? value : shown;
  const v = Math.abs(cur - Math.round(cur)) < 0.005 ? Math.round(cur) : Math.round(cur * 100) / 100;
  return <span className={className}>{usd(v)}</span>;
}

/** Pemilih rank: tombol berikon yang membuka grid 25 rank. */
function RankPicker({
  label, value, onChange, min, max,
}: { label: string; value: string; onChange: (id: string) => void; min?: number; max?: number }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const r = rankById(value);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  return (
    <div className={styles.picker} ref={ref}>
      <span className={styles.pickerLabel}>{label}</span>
      <button type="button" className={styles.pickerBtn} onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="listbox">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span
            key={value}
            className={styles.pickerIcon}
            initial={{ scale: 0.4, rotate: -25, opacity: 0, filter: "blur(6px)" }}
            animate={{ scale: 1, rotate: 0, opacity: 1, filter: "blur(0px)" }}
            exit={{ scale: 0.4, rotate: 25, opacity: 0, filter: "blur(6px)" }}
            transition={{ type: "spring", stiffness: 320, damping: 22 }}
          >
            <RankIcon id={value} size={64} />
          </motion.span>
        </AnimatePresence>
        <span className={styles.pickerName}>{r?.label}</span>
        <span className={styles.pickerCaret} aria-hidden="true" />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            className={styles.pickerPanel}
            role="listbox"
            initial={{ opacity: 0, y: -8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            data-lenis-prevent
          >
            {TIERS.map((t) => (
              <div key={t} className={styles.pickerRow}>
                <span className={styles.pickerTier}>{TIER_LABEL[t]}</span>
                <div className={styles.pickerOpts}>
                  {RANKS.filter((x) => x.tier === t).map((x) => {
                    const i = RANK_INDEX[x.id];
                    const disabled = (min !== undefined && i < min) || (max !== undefined && i > max);
                    return (
                      <button
                        key={x.id}
                        type="button"
                        role="option"
                        aria-selected={x.id === value}
                        disabled={disabled}
                        className={`${styles.pickerOpt} ${x.id === value ? styles.pickerOptOn : ""}`}
                        onClick={() => { onChange(x.id); setOpen(false); }}
                        title={x.label}
                      >
                        <RankIcon src={x.icon} size={34} />
                        <span>{x.div || "R"}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default function BoostingClient() {
  const { lang } = useLang();
  const id = lang === "id";
  const [data, setData] = useState<BoostingPricing>(DEFAULT_BOOSTING);
  const [region, setRegionState] = useState<Region>("asia");
  const [from, setFrom] = useState("gold-1");
  const [to, setTo] = useState("platinum-1");
  const [waNumber, setWaNumber] = useState(process.env.NEXT_PUBLIC_WA_NUMBER || "");
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [game, setGameState] = useState<GameId>("valorant");
  const live = game === "valorant";
  const calcRef = useRef<HTMLElement>(null);
  const regionRef = useRef<HTMLDivElement>(null);

  // Bar region menempel tepat di bawah navbar (tingginya bisa berubah karena
  // banner pengumuman / navbar mengecil saat scroll) + tandai saat menempel.
  useEffect(() => {
    const bar = regionRef.current;
    const nav = document.querySelector("nav");
    if (!bar || !live) return;
    let navH = 64;
    const sync = () => {
      navH = nav ? Math.round(nav.getBoundingClientRect().height) : 64;
      bar.style.setProperty("--nav-h", `${navH}px`);
      const stuck = bar.getBoundingClientRect().top <= navH + 0.5;
      bar.dataset.stuck = stuck ? "1" : "0";
    };
    sync();
    const ro = nav ? new ResizeObserver(sync) : null;
    if (nav) ro!.observe(nav);
    addEventListener("scroll", sync, { passive: true });
    addEventListener("resize", sync);
    return () => { ro?.disconnect(); removeEventListener("scroll", sync); removeEventListener("resize", sync); };
  }, [live]);

  useEffect(() => {
    fetch("/api/boosting").then((r) => r.json()).then((d) => { if (d?.ok && d.data) setData(d.data); }).catch(() => {});
    fetch("/api/admin/pricing").then((r) => r.json()).then((d) => { if (d?.ok && d.data?.waNumber) setWaNumber(d.data.waNumber); }).catch(() => {});
    // region terakhir & game dari URL (?game=cs2) dibaca setelah hidrasi
    // supaya HTML server & klien tetap sama
    const t = window.setTimeout(() => {
      const g = new URLSearchParams(location.search).get("game");
      if (isGameId(g)) setGameState(g);
      try {
        const saved = localStorage.getItem(REGION_KEY) as Region | null;
        if (saved && (REGIONS as readonly string[]).includes(saved)) setRegionState(saved);
      } catch {}
    }, 0);
    return () => window.clearTimeout(t);
  }, []);

  // Ganti kategori game; disimpan di URL supaya link bisa dibagikan
  const setGame = (g: GameId) => {
    setGameState(g);
    const url = new URL(location.href);
    if (g === "valorant") url.searchParams.delete("game"); else url.searchParams.set("game", g);
    history.replaceState(null, "", url.toString());
  };

  const setRegion = (r: Region) => {
    setRegionState(r);
    try { localStorage.setItem(REGION_KEY, r); } catch {}
  };


  const waLink = (text: string) =>
    `https://wa.me/${(waNumber || "6281234567890").replace(/[^0-9]/g, "")}?text=${encodeURIComponent(text)}`;
  const order = (service: string, detail: string, price?: number) => {
    const lines = [
      id ? "Halo, saya mau order Boosting Valorant:" : "Hi, I'd like to order Valorant Boosting:",
      `• ${id ? "Layanan" : "Service"}: ${service}`,
      detail ? `• ${detail}` : "",
      `• Region: ${REGION_LABEL[region]}`,
      price !== undefined ? `• ${id ? "Harga" : "Price"}: ${usd(price)}` : "",
    ].filter(Boolean);
    return waLink(lines.join("\n"));
  };


  const notifyCs2 = waLink(
    id
      ? "Halo, saya tertarik boosting Counter-Strike 2. Tolong kabari saya saat layanannya sudah tersedia."
      : "Hi, I'm interested in Counter-Strike 2 boosting. Please let me know when it's available.",
  );

  const q = useMemo(() => quote(data, from, to, region), [data, from, to, region]);
  const fromIdx = RANK_INDEX[from], toIdx = RANK_INDEX[to];

  const pickRoute = (f: string, t: string) => {
    setFrom(f); setTo(t);
    calcRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  };
  const changeFrom = (v: string) => {
    setFrom(v);
    if (RANK_INDEX[to] <= RANK_INDEX[v]) setTo(RANKS[Math.min(RANKS.length - 1, RANK_INDEX[v] + 1)].id);
  };

  const steps = [
    { n: "01", t: id ? "Pilih layanan" : "Pick a service", d: id ? "Hitung harga rank boost di kalkulator, atau pilih placement / single win dari tabel." : "Price your rank boost with the calculator, or pick placement / single wins from the tables." },
    { n: "02", t: id ? "Chat admin" : "Message us", d: id ? "Tekan Order — pesan WhatsApp terisi otomatis dengan paket, region, dan harga. Bisa juga lewat Discord." : "Hit Order — the WhatsApp message is pre-filled with service, region and price. Discord works too." },
    { n: "03", t: id ? "Konfirmasi & bayar" : "Confirm & pay", d: id ? "Admin mengonfirmasi detail, estimasi waktu, dan cara pembayaran." : "We confirm the details, estimated time and payment method." },
    { n: "04", t: id ? "Boost berjalan" : "Boost in progress", d: id ? "Progres dikabarkan lewat chat sampai target rank tercapai." : "Progress updates over chat until your target rank is reached." },
  ];

  const FAQ = [
    {
      q: id ? "Apakah harganya sudah final?" : "Are the prices final?",
      a: id
        ? "Harga di halaman ini adalah harga dasar dalam USD sesuai region. Detail akhir (termasuk metode pembayaran) dikonfirmasi admin lewat chat sebelum boost dimulai."
        : "Prices on this page are base prices in USD per region. Final details (including payment method) are confirmed by the admin over chat before the boost starts.",
    },
    {
      q: id ? "Region mana yang harus saya pilih?" : "Which region should I pick?",
      a: id
        ? "Pilih region server akunmu: NA, ASIA/OCE (termasuk Asia Tenggara), atau EU. Harga di semua tabel ikut berubah."
        : "Pick your account's server region: NA, ASIA/OCE (including Southeast Asia), or EU. Every table updates to that region.",
    },
    {
      q: id ? "Bagaimana kalkulator menghitung harga?" : "How does the calculator work out the price?",
      a: id
        ? "Kalkulator menjumlahkan harga per divisi dari rank sekarang ke rank tujuan, dan otomatis memakai harga paket bila lebih murah."
        : "It adds up the per-division prices from your current rank to your target, and automatically uses package prices whenever they're cheaper.",
    },
    {
      q: id ? "Berapa lama prosesnya?" : "How long does it take?",
      a: id
        ? "Tergantung rank, region, dan jumlah divisi. Estimasi waktu diberikan admin saat kamu order."
        : "It depends on rank, region and the number of divisions. The admin gives an estimate when you order.",
    },
    {
      q: id ? "Berapa harga Battle Pass leveling?" : "How much is Battle Pass leveling?",
      a: id
        ? "Battle Pass leveling bisa disesuaikan dengan kebutuhanmu, jadi harganya dihitung per pesanan — hubungi admin."
        : "Battle Pass leveling is fully customizable, so it's priced per order — contact the admin.",
    },
  ];

  const saving = q ? Math.round((q.standardTotal - q.total) * 100) / 100 : 0;
  const routeText = `${rankById(from)?.label} → ${rankById(to)?.label}`;

  return (
    <>
      <Navbar />

      {/* ── Hero ───────────────────────────────────────────────────────── */}
      <section className={styles.hero}>
        <ParticleField className={styles.heroParticles} variant="ambient" />
        <div className={styles.heroShade} aria-hidden="true" />
        {live ? <RankOrbit key="orbit" /> : <Radar key="radar" />}
        <div className={`wrap ${styles.heroInner}`}>
          {/* Pemilih kategori game */}
          <div className={`${styles.games} fx-rise`} role="tablist" aria-label={id ? "Pilih game" : "Choose a game"}>
            {GAMES.map((g) => {
              const on = game === g.id;
              return (
                <button
                  key={g.id}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  className={`${styles.gameBtn} ${on ? styles.gameOn : ""}`}
                  onClick={() => setGame(g.id)}
                >
                  {on && <motion.span layoutId="gamePill" className={styles.gamePill} transition={{ type: "spring", stiffness: 380, damping: 32 }} />}
                  <span className={styles.gameIcon}>
                    {g.id === "valorant" ? <RankIcon src="/ranks/radiant.png" size={26} /> : <CrosshairIcon size={24} />}
                  </span>
                  <span className={styles.gameText}>
                    <b>{g.name}</b>
                    <small className={g.status === "soon" ? styles.soonTag : styles.liveTag}>
                      {g.status === "soon" ? "Coming soon" : id ? "Tersedia" : "Available"}
                    </small>
                  </span>
                </button>
              );
            })}
          </div>

          <span key={`eb-${game}`} className={`eyebrow ${styles.heroEyebrow} fx-rise`}>
            <Scramble text={live ? (id ? "Valorant · Jasa Boosting" : "Valorant · Boosting Service") : (id ? "Counter-Strike 2 · Segera hadir" : "Counter-Strike 2 · Coming soon")} />
          </span>
          <h1 className={styles.heroTitle} key={`t-${game}`}>
            <SplitText
              delay={0.1}
              lines={live
                ? (id
                  ? [{ text: "Naik rank lebih cepat." }, { text: "Tanpa ribet.", className: styles.dim }]
                  : [{ text: "Climb faster." }, { text: "Zero hassle.", className: styles.dim }])
                : (id
                  ? [{ text: "Counter-Strike 2." }, { text: "Segera hadir.", className: styles.dim }]
                  : [{ text: "Counter-Strike 2." }, { text: "Coming soon.", className: styles.dim }])}
            />
          </h1>
          <p key={`d-${game}`} className={`${styles.heroDesc} fx-rise`} style={{ animationDelay: "0.5s" }}>
            {live
              ? (id
                ? "Rank boost, placement matches, dan win per game untuk semua region. Harga jelas dalam USD — hitung sendiri, lalu order lewat WhatsApp atau Discord."
                : "Rank boosts, placement matches and per-game wins for every region. Clear USD pricing — price it yourself, then order on WhatsApp or Discord.")
              : (id
                ? "Layanan boosting CS2 sedang kami siapkan. Mau jadi yang pertama tahu saat dibuka? Kabari kami lewat WhatsApp atau gabung Discord."
                : "CS2 boosting is on its way. Want to be first to know when it opens? Ping us on WhatsApp or join the Discord.")}
          </p>
          <div key={`c-${game}`} className={`${styles.heroCta} fx-rise`} style={{ animationDelay: "0.65s" }}>
            {live ? (
              <>
                <Magnetic>
                  <a href="#calculator" className={`btn ${styles.ctaPrimary}`} data-cursor={id ? "Hitung" : "Price"}>
                    {id ? "Hitung Harga" : "Get a Price"}
                  </a>
                </Magnetic>
                <Magnetic>
                  <a href="#prices" className="btn btn-ghost">{id ? "Lihat Pricelist" : "View Pricelist"}</a>
                </Magnetic>
              </>
            ) : (
              <>
                <Magnetic>
                  <a href={notifyCs2} target="_blank" rel="noopener noreferrer" className="btn btn-wa" data-cursor={id ? "Kabari" : "Notify"}>
                    <WaIcon /> {id ? "Kabari Saya" : "Notify Me"}
                  </a>
                </Magnetic>
                <Magnetic>
                  <a href={data.discordUrl} target="_blank" rel="noopener noreferrer" className={`btn btn-ghost ${styles.discordBtn}`}>
                    <DiscordIcon /> Discord · {data.discordName}
                  </a>
                </Magnetic>
              </>
            )}
          </div>
          {live && (
            <ul className={`${styles.trust} fx-rise`} style={{ animationDelay: "0.8s" }}>
              {(id
                ? ["Semua region", "Akun aman", "Proses cepat", "Garansi puas"]
                : ["All regions", "Safe accounts", "Fast turnaround", "Satisfaction guaranteed"]
              ).map((t) => <li key={t}>{t}</li>)}
            </ul>
          )}
        </div>

      </section>

      {live ? (<>
      {/* ── Pemilih region (menempel) ──────────────────────────────────── */}
      <div className={styles.regionBar} ref={regionRef}>
        <div className={`wrap ${styles.regionInner}`}>
          <span className={styles.regionLbl}>Region</span>
          <div className={styles.segment} role="radiogroup" aria-label="Region">
            {REGIONS.map((r) => (
              <button
                key={r}
                type="button"
                role="radio"
                aria-checked={region === r}
                className={`${styles.segBtn} ${region === r ? styles.segOn : ""}`}
                onClick={() => setRegion(r)}
              >
                {region === r && <motion.span layoutId="regionPill" className={styles.segPill} transition={{ type: "spring", stiffness: 420, damping: 34 }} />}
                <span className={styles.segLabel}>
                  <i className={styles.segDot} aria-hidden="true" />
                  {REGION_LABEL[r]}
                </span>
              </button>
            ))}
          </div>
          <span className={styles.regionNote} aria-live="polite">
            {id ? "Harga untuk" : "Prices for"}{" "}
            <motion.b key={region} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}>
              {REGION_LABEL[region]}
            </motion.b>{" "}
            · USD
          </span>
        </div>
      </div>

      {/* ── Kalkulator ─────────────────────────────────────────────────── */}
      <section id="calculator" ref={calcRef} className={`section ${styles.calcSection}`}>
        <div className="wrap">
          <Reveal>
            <div className={styles.calc}>
              <span className={styles.calcGlow} aria-hidden="true" />
              <div className={styles.calcHead}>
                <span className="eyebrow">{id ? "Kalkulator rank boost" : "Rank boost calculator"}</span>
                <h2 className={styles.calcTitle}>{id ? "Dari mana ke mana?" : "Where to?"}</h2>
              </div>

              <div className={styles.calcRow}>
                <RankPicker label={id ? "Rank sekarang" : "Current rank"} value={from} onChange={changeFrom} max={RANKS.length - 2} />
                <div className={styles.calcArrow} aria-hidden="true">
                  <span className={styles.arrowLine} />
                  <span className={styles.arrowCount}>{Math.max(0, toIdx - fromIdx)} {id ? "divisi" : "divisions"}</span>
                </div>
                <RankPicker label={id ? "Rank tujuan" : "Target rank"} value={to} onChange={setTo} min={fromIdx + 1} />
              </div>

              <div className={styles.calcResult}>
                <div className={styles.totalBox}>
                  <span className={styles.totalLbl}>Total · {REGION_LABEL[region]}</span>
                  {q ? <RollingPrice value={q.total} className={styles.total} /> : <span className={styles.total}>—</span>}
                  <AnimatePresence>
                    {saving > 0 && (
                      <motion.span
                        className={styles.save}
                        initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}
                      >
                        {id ? `Hemat ${usd(saving)} pakai harga paket` : `You save ${usd(saving)} with package pricing`}
                        <s>{usd(q!.standardTotal)}</s>
                      </motion.span>
                    )}
                  </AnimatePresence>
                </div>

                {q && (
                  <ol className={styles.legs} data-lenis-prevent>
                    {q.legs.map((l) => (
                      <li key={`${l.from}-${l.to}`} className={l.pkg ? styles.legPkg : ""}>
                        <RankIcon id={l.from} size={18} />
                        <span>{rankById(l.from)?.label} → {rankById(l.to)?.label}</span>
                        {l.pkg && <b>{id ? "Paket" : "Package"}</b>}
                        <em>{usd(l.price)}</em>
                      </li>
                    ))}
                  </ol>
                )}

                <div className={styles.calcCta}>
                  <a
                    href={q ? order("Rank Boost", routeText, q.total) : "#"}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn-wa"
                    data-cursor="Order"
                  >
                    <WaIcon /> {id ? "Order via WhatsApp" : "Order on WhatsApp"}
                  </a>
                  <a href={data.discordUrl} target="_blank" rel="noopener noreferrer" className={`btn btn-ghost ${styles.discordBtn}`} data-cursor="Discord"><DiscordIcon /> Discord · {data.discordName}</a>
                </div>
              </div>
            </div>
          </Reveal>
        </div>
      </section>

      {/* ── Paket rank boost ───────────────────────────────────────────── */}
      <section id="prices" className="section">
        <div className="wrap">
          <div className={styles.head}>
            <span className="eyebrow"><Scramble text={id ? "Paket rank boost" : "Rank boost packages"} /></span>
            <h2 className={styles.title}><SplitText lines={[{ text: id ? "Lompat satu tier penuh." : "Jump a full tier." }]} inView stagger={0.015} /></h2>
          </div>
          <Stagger className={styles.pkgGrid}>
            {data.packages.map((pk) => {
              const price = pk.price[region];
              const std = quote({ ...data, packages: [] }, pk.from, pk.to, region)?.total ?? 0;
              return (
                <StaggerItem key={`${pk.from}-${pk.to}`}>
                  <Tilt max={8} className={`card ${styles.pkg}`}>
                    <div className={styles.pkgIcons}>
                      <RankIcon id={pk.from} size={52} className={styles.pkgFrom} />
                      <span className={styles.pkgArrow} aria-hidden="true" />
                      <RankIcon id={pk.to} size={64} className={styles.pkgTo} />
                    </div>
                    <div className={styles.pkgRoute}>{rankById(pk.from)?.label} → {rankById(pk.to)?.label}</div>
                    <div className={styles.pkgPrice}>
                      <AnimatePresence mode="popLayout" initial={false}>
                        <motion.span key={`${region}-${price}`} initial={{ y: 18, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -18, opacity: 0 }} transition={{ duration: 0.35 }}>
                          {usd(price)}
                        </motion.span>
                      </AnimatePresence>
                      {std > price && <s>{usd(std)}</s>}
                    </div>
                    <div className={styles.pkgActions}>
                      <a href={order(id ? "Paket Rank Boost" : "Rank Boost Package", `${rankById(pk.from)?.label} → ${rankById(pk.to)?.label}`, price)} target="_blank" rel="noopener noreferrer" className={`btn ${styles.pkgBtn}`}>
                        Order
                      </a>
                      <button type="button" className={styles.linkBtn} onClick={() => pickRoute(pk.from, pk.to)}>
                        {id ? "Buka di kalkulator" : "Open in calculator"}
                      </button>
                    </div>
                  </Tilt>
                </StaggerItem>
              );
            })}
          </Stagger>
        </div>
      </section>

      {/* ── Standard rank boost ────────────────────────────────────────── */}
      <section className="section">
        <div className="wrap">
          <div className={styles.head}>
            <span className="eyebrow"><Scramble text={id ? "Standard rank boost" : "Standard rank boost"} /></span>
            <h2 className={styles.title}><SplitText lines={[{ text: id ? "Per divisi, sesuai kebutuhan." : "Per division, exactly what you need." }]} inView stagger={0.012} /></h2>
            <p className={styles.headSub}>{id ? "Klik baris mana pun untuk membukanya di kalkulator." : "Click any row to open it in the calculator."}</p>
          </div>
          <Reveal>
            <div className={styles.stdGrid}>
              {data.standard.map((pr, i) => {
                const a = RANKS[i], b = RANKS[i + 1];
                return (
                  <button
                    key={a.id}
                    type="button"
                    className={styles.stdRow}
                    onClick={() => pickRoute(a.id, b.id)}
                    style={{ ["--i" as string]: i }}
                  >
                    <RankIcon src={a.icon} size={22} />
                    <span className={styles.stdRoute}>{a.label} <i>→</i> {b.label}</span>
                    <span className={styles.stdPrice} key={region}>{usd(pr[region])}</span>
                  </button>
                );
              })}
            </div>
          </Reveal>
        </div>
      </section>

      {/* ── Placement & single wins ────────────────────────────────────── */}
      <section className="section">
        <div className={`wrap ${styles.twoCol}`}>
          <Reveal className={styles.tableCol}>
            <div className={`card ${styles.table}`}>
              <div className={styles.tableHead}>
                <span className="eyebrow">Placement matches</span>
                <h3>{id ? "5 game · garansi 3+ menang" : "5 games · guaranteed 3+ wins"}</h3>
              </div>
              <ul>
                {TIERS.map((t) => (
                  <li key={t}>
                    <RankIcon src={tierIcon(t)} size={24} />
                    <span>{t === "radiant" ? "Radiant" : `${TIER_LABEL[t]} 1–3`}</span>
                    <b key={region}>{usd(data.placement[t][region])}</b>
                    <a href={order("Placement Matches (5 games)", t === "radiant" ? "Radiant" : `${TIER_LABEL[t]} 1–3`, data.placement[t][region])} target="_blank" rel="noopener noreferrer" aria-label={`Order ${TIER_LABEL[t]}`}>Order</a>
                  </li>
                ))}
              </ul>
            </div>
          </Reveal>
          <Reveal delay={0.1} className={styles.tableCol}>
            <div className={`card ${styles.table}`}>
              <div className={styles.tableHead}>
                <span className="eyebrow">Single game wins</span>
                <h3>{id ? "Bayar per kemenangan" : "Pay per win"}</h3>
              </div>
              <ul>
                {SINGLE_KEYS.map((k) => (
                  <li key={k}>
                    <RankIcon src={singleIcon(k)} size={24} />
                    <span>{singleLabel(k)}</span>
                    <b key={region}>{usd(data.single[k][region])}</b>
                    <a href={order("Single Game Win", singleLabel(k), data.single[k][region])} target="_blank" rel="noopener noreferrer" aria-label={`Order ${singleLabel(k)}`}>Order</a>
                  </li>
                ))}
              </ul>
            </div>
          </Reveal>
        </div>
      </section>

      {/* ── Battle pass ────────────────────────────────────────────────── */}
      <section className="section-sm">
        <div className="wrap">
          <Reveal>
            <div className={styles.bp}>
              <span className={styles.bpShine} aria-hidden="true" />
              <div>
                <span className="eyebrow">Battle Pass leveling</span>
                <h3 className={styles.bpTitle}>{id ? "Hubungi kami untuk harga" : "Contact us for pricing"}</h3>
                <p>{id ? "Bisa disesuaikan sepenuhnya supaya hadiah Battle Pass-mu terbuka dengan cepat." : "Fully customizable to get your Battle Pass rewards quickly and efficiently."}</p>
              </div>
              <div className={styles.bpCta}>
                <a href={order("Battle Pass Leveling", "")} target="_blank" rel="noopener noreferrer" className="btn btn-wa"><WaIcon /> {id ? "Tanya harga" : "Ask for a price"}</a>
                <a href={data.discordUrl} target="_blank" rel="noopener noreferrer" className={`btn btn-ghost ${styles.discordBtn}`} data-cursor="Discord"><DiscordIcon /> Discord</a>
              </div>
            </div>
          </Reveal>
        </div>
      </section>

      {/* ── Cara order ─────────────────────────────────────────────────── */}
      <section className="section">
        <div className="wrap">
          <div className={styles.head}>
            <span className="eyebrow"><Scramble text={id ? "Cara order" : "How to order"} /></span>
            <h2 className={styles.title}><SplitText lines={[{ text: id ? "Empat langkah, tanpa drama." : "Four steps, no drama." }]} inView stagger={0.014} /></h2>
          </div>
          <div className={styles.steps}>
            <motion.span
              className={styles.stepsLine}
              initial={{ scaleX: 0 }}
              whileInView={{ scaleX: 1 }}
              viewport={{ once: true, margin: "0px 0px -15% 0px" }}
              transition={{ duration: 1.6, ease: [0.22, 1, 0.36, 1] }}
              aria-hidden="true"
            />
            {steps.map((s, i) => (
              <Reveal key={s.n} className={styles.step} delay={0.15 + i * 0.15}>
                <div className={styles.stepNum}><span>{s.n}</span></div>
                <h3>{s.t}</h3>
                <p>{s.d}</p>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* ── FAQ ────────────────────────────────────────────────────────── */}
      <section className="section">
        <div className={`wrap ${styles.faqLayout}`}>
          <div className={styles.head}>
            <span className="eyebrow">FAQ</span>
            <h2 className={styles.title}><SplitText lines={[{ text: id ? "Sebelum kamu order." : "Before you order." }]} inView stagger={0.015} /></h2>
          </div>
          <Stagger className={styles.faqList}>
            {FAQ.map((f, i) => {
              const open = openFaq === i;
              return (
                <StaggerItem key={f.q} className={`${styles.faqItem} ${open ? styles.faqOpen : ""}`}>
                  <button type="button" className={styles.faqQ} aria-expanded={open} onClick={() => setOpenFaq(open ? null : i)}>
                    <span className={styles.faqNum}>{String(i + 1).padStart(2, "0")}</span>
                    <span className={styles.faqText}>{f.q}</span>
                    <span className={styles.faqIcon} aria-hidden="true" />
                  </button>
                  <AnimatePresence initial={false}>
                    {open && (
                      <motion.div key="a" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }} style={{ overflow: "hidden" }}>
                        <p className={styles.faqA}>{f.a}</p>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </StaggerItem>
              );
            })}
          </Stagger>
        </div>
      </section>

      {/* ── Kontak ─────────────────────────────────────────────────────── */}
      <section className="section">
        <div className="wrap">
          <Reveal>
            <div className={styles.contact}>
              <div>
                <span className="eyebrow">{id ? "Kontak" : "Contact"}</span>
                <h2 className={styles.contactTitle}>{id ? "Siap naik rank?" : "Ready to climb?"}</h2>
              </div>
              <div className={styles.contactCta}>
                <a href={order(id ? "Konsultasi" : "Inquiry", "")} target="_blank" rel="noopener noreferrer" className="btn btn-wa"><WaIcon /> WhatsApp</a>
                <a href={data.discordUrl} target="_blank" rel="noopener noreferrer" className={`btn btn-ghost ${styles.discordBtn}`} data-cursor="Discord"><DiscordIcon /> Discord · {data.discordName}</a>
              </div>
            </div>
          </Reveal>
          <p className={styles.disclaimer}>
            {id
              ? "UNWANTED LABS tidak berafiliasi dengan, disponsori, atau didukung oleh Riot Games. VALORANT dan ikon rank adalah merek dagang milik Riot Games, Inc."
              : "UNWANTED LABS is not affiliated with, sponsored or endorsed by Riot Games. VALORANT and its rank icons are trademarks of Riot Games, Inc."}
          </p>
        </div>
      </section>
      </>) : (
        /* ── CS2: segera hadir ────────────────────────────────────────── */
        <section className="section">
          <div className="wrap">
            <Reveal>
              <div className={styles.soon}>
                <span className={styles.soonScan} aria-hidden="true" />
                <div className={styles.soonIcon}><CrosshairIcon size={44} /></div>
                <span className="eyebrow">Counter-Strike 2</span>
                <h2 className={styles.soonTitle}>{id ? "Layanan & harga sedang disiapkan." : "Services & pricing in the works."}</h2>
                <p className={styles.soonText}>
                  {id
                    ? "Kami belum menerima order CS2. Tinggalkan pesan dan kamu akan dikabari begitu layanannya dibuka."
                    : "We're not taking CS2 orders yet. Leave a message and you'll hear from us as soon as it opens."}
                </p>
                <div className={styles.soonCta}>
                  <a href={notifyCs2} target="_blank" rel="noopener noreferrer" className="btn btn-wa"><WaIcon /> {id ? "Kabari Saya" : "Notify Me"}</a>
                  <a href={data.discordUrl} target="_blank" rel="noopener noreferrer" className={`btn btn-ghost ${styles.discordBtn}`}><DiscordIcon /> Discord · {data.discordName}</a>
                </div>
                <button type="button" className={styles.linkBtn} onClick={() => { setGame("valorant"); scrollTo({ top: 0, behavior: "smooth" }); }}>
                  {id ? "Sementara itu, lihat boosting Valorant →" : "Meanwhile, check out Valorant boosting →"}
                </button>
              </div>
            </Reveal>
            <p className={styles.disclaimer}>
              {id
                ? "UNWANTED LABS tidak berafiliasi dengan, disponsori, atau didukung oleh Valve Corporation. Counter-Strike adalah merek dagang milik Valve Corporation."
                : "UNWANTED LABS is not affiliated with, sponsored or endorsed by Valve Corporation. Counter-Strike is a trademark of Valve Corporation."}
            </p>
          </div>
        </section>
      )}


      <a href={live ? order(id ? "Konsultasi" : "Inquiry", "") : notifyCs2} target="_blank" rel="noopener noreferrer" className="wa-float" title="Chat Admin via WhatsApp" data-cursor="Chat">
        <WaIcon size={22} />
      </a>
    </>
  );
}
