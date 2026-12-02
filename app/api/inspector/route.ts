import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { getAdminDb } from "@/lib/firebase-admin";
import { rateLimited, safeDocId } from "@/lib/rate-limit";

// Vercel Hobby memotong fungsi di 10 detik; anggaran internal di bawah dibuat
// muat di situ. Di paket Pro angka ini yang berlaku.
export const maxDuration = 30;

const UA        = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const UA_MOBILE = "okhttp/3.14.9";

// ── ISO 14496-12 MP4 box parser ────────────────────────────────────────────
interface MP4Info {
  fps: number | null;
  codec: string | null;
  width: number | null;
  height: number | null;
  audioTrackCount: number;
  totalSize: number | null;
}

const CODEC_4CC_MAP: Record<string, string> = {
  avc1: "H.264",
  avc3: "H.264",
  hvc1: "H.265",
  hev1: "H.265",
  av01: "AV1",
  vp09: "VP9",
  vp08: "VP9",
};

const MOOV_CHILDREN = new Set(["mvhd", "trak", "udta", "iods", "mvex", "meta", "free", "skip"]);

function r16(b: Uint8Array, o: number): number {
  return (b[o] << 8) | b[o + 1];
}
function r32(b: Uint8Array, o: number): number {
  return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
}
function btype(b: Uint8Array, o: number): string {
  return String.fromCharCode(b[o + 4], b[o + 5], b[o + 6], b[o + 7]);
}
function readBoxSize(b: Uint8Array, o: number, end: number): { size: number; hdr: number } | null {
  if (o + 8 > end) return null;
  const sz = r32(b, o);
  if (sz === 0) return { size: end - o, hdr: 8 };
  if (sz === 1) {
    if (o + 16 > end) return null;
    const size = r32(b, o + 8) * 4294967296 + r32(b, o + 12);
    return size >= 16 ? { size, hdr: 16 } : null;
  }
  return sz >= 8 ? { size: sz, hdr: 8 } : null;
}
function findBox(b: Uint8Array, start: number, end: number, type: string): number {
  let i = start;
  while (i + 8 <= end) {
    const info = readBoxSize(b, i, end);
    if (!info) break;
    if (btype(b, i) === type) return i;
    i += info.size;
  }
  return -1;
}

function findMoov(buf: Uint8Array): { start: number; end: number } | null {
  const len = buf.length;
  const top = findBox(buf, 0, len, "moov");
  if (top >= 0) {
    const info = readBoxSize(buf, top, len);
    if (info) return { start: top, end: Math.min(top + info.size, len) };
  }
  // Tail slice fallback: buf may start mid-mdat, so scan byte-by-byte for a valid moov header
  for (let i = 4; i + 12 <= len; i++) {
    if (buf[i] === 0x6d && buf[i + 1] === 0x6f && buf[i + 2] === 0x6f && buf[i + 3] === 0x76) {
      const boxStart = i - 4;
      const boxSz = r32(buf, boxStart);
      if (boxSz < 32 || boxSz > 32 * 1024 * 1024) continue;
      const childStart = boxStart + 8;
      if (childStart + 8 > len) continue;
      const childSz = r32(buf, childStart);
      if (childSz >= 8 && MOOV_CHILDREN.has(btype(buf, childStart))) {
        return { start: boxStart, end: Math.min(boxStart + boxSz, len) };
      }
    }
  }
  return null;
}

function parseMP4Info(buf: Uint8Array, totalSize: number | null = null): MP4Info {
  const result: MP4Info = { fps: null, codec: null, width: null, height: null, audioTrackCount: 0, totalSize };
  const moov = findMoov(buf);
  if (!moov) return result;

  let trak = moov.start + 8;
  while (trak + 8 <= moov.end) {
    const trakInfo = readBoxSize(buf, trak, moov.end);
    if (!trakInfo) break;
    const trakEnd = Math.min(trak + trakInfo.size, moov.end);

    if (btype(buf, trak) === "trak") {
      const mdia = findBox(buf, trak + 8, trakEnd, "mdia");
      if (mdia >= 0) {
        const mdiaInfo = readBoxSize(buf, mdia, trakEnd);
        const mdiaEnd = mdiaInfo ? Math.min(mdia + mdiaInfo.size, trakEnd) : trakEnd;
        const hdlr = findBox(buf, mdia + 8, mdiaEnd, "hdlr");
        const handlerType = hdlr >= 0 && hdlr + 20 <= mdiaEnd
          ? String.fromCharCode(buf[hdlr + 16], buf[hdlr + 17], buf[hdlr + 18], buf[hdlr + 19])
          : "";

        if (handlerType === "soun") {
          result.audioTrackCount += 1;
        } else if (handlerType === "vide" || !handlerType) {
          const mdhd = findBox(buf, mdia + 8, mdiaEnd, "mdhd");
          const ver = mdhd >= 0 && mdhd + 9 <= mdiaEnd ? buf[mdhd + 8] : 0;
          const ts = mdhd >= 0
            ? (ver === 1
                ? (mdhd + 32 <= mdiaEnd ? r32(buf, mdhd + 28) : 0)
                : (mdhd + 24 <= mdiaEnd ? r32(buf, mdhd + 20) : 0))
            : 0;

          const minf = findBox(buf, mdia + 8, mdiaEnd, "minf");
          if (minf >= 0) {
            const minfInfo = readBoxSize(buf, minf, mdiaEnd);
            const minfEnd = minfInfo ? Math.min(minf + minfInfo.size, mdiaEnd) : mdiaEnd;
            const stbl = findBox(buf, minf + 8, minfEnd, "stbl");
            if (stbl >= 0) {
              const stblInfo = readBoxSize(buf, stbl, minfEnd);
              const stblEnd = stblInfo ? Math.min(stbl + stblInfo.size, minfEnd) : minfEnd;

              const stsd = findBox(buf, stbl + 8, stblEnd, "stsd");
              if (stsd >= 0 && stsd + 24 <= stblEnd) {
                const fourCC = String.fromCharCode(buf[stsd + 20], buf[stsd + 21], buf[stsd + 22], buf[stsd + 23]).toLowerCase();
                if (!result.codec && CODEC_4CC_MAP[fourCC]) {
                  result.codec = CODEC_4CC_MAP[fourCC];
                }
                if (stsd + 52 <= stblEnd) {
                  const w = r16(buf, stsd + 48);
                  const h = r16(buf, stsd + 50);
                  if (!result.width && w > 0 && w <= 8192) result.width = w;
                  if (!result.height && h > 0 && h <= 8192) result.height = h;
                }
              }

              const stts = findBox(buf, stbl + 8, stblEnd, "stts");
              if (ts > 0 && result.fps === null && stts >= 0 && stts + 16 <= stblEnd) {
                const sttsInfo = readBoxSize(buf, stts, stblEnd);
                const sttsEnd = sttsInfo ? Math.min(stts + sttsInfo.size, stblEnd) : stblEnd;
                const entryCount = r32(buf, stts + 12);
                let totalSamples = 0;
                let totalDuration = 0;
                let pos = stts + 16;
                for (let e = 0; e < entryCount && pos + 8 <= sttsEnd; e++, pos += 8) {
                  const count = r32(buf, pos);
                  const delta = r32(buf, pos + 4);
                  if (delta > 0 && count > 0) {
                    totalSamples += count;
                    totalDuration += count * delta;
                  }
                }
                if (totalSamples > 0 && totalDuration > 0) {
                  const rawFps = (totalSamples * ts) / totalDuration;
                  if (rawFps >= 1 && rawFps <= 240) {
                    const rounded = Math.round(rawFps);
                    result.fps = Math.abs(rawFps - rounded) <= 0.05
                      ? rounded
                      : Math.round(rawFps * 100) / 100;
                  }
                }
              }
            }
          }
        }
      }
    }
    trak += trakInfo.size;
  }
  return result;
}

function readChunkByte(chunks: Uint8Array[], offset: number): number {
  let pos = offset;
  for (const c of chunks) {
    if (pos < c.length) return c[pos];
    pos -= c.length;
  }
  return -1;
}
function readChunkU32(chunks: Uint8Array[], offset: number): number {
  const b0 = readChunkByte(chunks, offset);
  const b1 = readChunkByte(chunks, offset + 1);
  const b2 = readChunkByte(chunks, offset + 2);
  const b3 = readChunkByte(chunks, offset + 3);
  if (b0 < 0 || b1 < 0 || b2 < 0 || b3 < 0) return 0;
  return ((b0 << 24) | (b1 << 16) | (b2 << 8) | b3) >>> 0;
}
function shouldStopHeadStream(chunks: Uint8Array[], total: number, maxBytes: number): boolean {
  let off = 0;
  while (off + 8 <= total) {
    const sz32 = readChunkU32(chunks, off);
    const t = String.fromCharCode(
      readChunkByte(chunks, off + 4),
      readChunkByte(chunks, off + 5),
      readChunkByte(chunks, off + 6),
      readChunkByte(chunks, off + 7)
    );
    let boxSz = sz32;
    if (sz32 === 1 && off + 16 <= total) {
      boxSz = readChunkU32(chunks, off + 8) * 4294967296 + readChunkU32(chunks, off + 12);
    }
    if (boxSz < 8) break;
    if (t === "moov" && total >= off + boxSz) return true;
    if (t === "mdat" && boxSz > maxBytes) return true;
    off += boxSz;
  }
  return false;
}

// ── Stream-limited fetch: read at most maxBytes to avoid OOM ───────────────
async function fetchPartial(
  url: string,
  maxBytes = 2097152,
  extraHeaders: Record<string, string> = {},
  budgetMs = 6000,
  stopEarly?: "head" | "tail"
): Promise<{ buf: Uint8Array; totalSize: number | null } | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(1000, budgetMs));
    const res = await fetch(url, {
      headers: { "User-Agent": UA_MOBILE, Referer: "https://www.tiktok.com/", ...extraHeaders },
      redirect: "follow",
      signal: controller.signal,
    });
    if (!res.ok && res.status !== 206) { clearTimeout(timer); return null; }
    if (!res.body) { clearTimeout(timer); return null; }

    const crMatch = res.headers.get("content-range")?.match(/\/(\d+)$/);
    const totalSize = crMatch ? Number(crMatch[1]) : null;

    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (total < maxBytes) {
        const { done, value } = await reader.read();
        if (done || !value) break;
        chunks.push(value);
        total += value.length;
        if (stopEarly === "head" && shouldStopHeadStream(chunks, total, maxBytes)) {
          break;
        }
      }
    } finally {
      reader.cancel().catch(() => {});
      clearTimeout(timer);
    }
    const buf = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) { buf.set(c, off); off += c.length; }
    return { buf, totalSize };
  } catch { return null; }
}

interface CdnCandidate {
  url: string;
  size?: number;
  ua?: string;
}

// ── Detect FPS/Codec/AudioTracks from a direct TikTok CDN/API URL ──────────
// Uses Range requests on the REAL TikTok CDN (not third-party proxies).
// tikcdn.io/ssstik re-encodes videos and returns wrong fps — do NOT use it.
async function inspectMP4FromCDN(
  candidates: CdnCandidate[],
  deadline: number
): Promise<MP4Info | null> {
  let partialBest: MP4Info | null = null;

  for (const { url, size, ua } of candidates) {
    if (!url) continue;
    let left = deadline - Date.now();
    if (left < 1200) break;

    const uaHeader: Record<string, string> = ua ? { "User-Agent": ua } : {};

    // First 2MB: TikTok videos use faststart (moov at beginning)
    const head = await fetchPartial(
      url,
      2097152,
      { Range: "bytes=0-2097151", ...uaHeader },
      Math.min(4500, left),
      "head"
    );
    const knownSize = head?.totalSize || size || null;
    if (head) {
      const info = parseMP4Info(head.buf, knownSize);
      if (info.fps !== null) return info;
      if (info.codec || info.audioTrackCount > 0 || info.totalSize) partialBest = partialBest ?? info;
    }

    // Tail 1.5MB fallback: for non-faststart files (moov after mdat)
    left = deadline - Date.now();
    const tailSize = 1572864;
    if (left >= 1200) {
      const rangeVal = knownSize && knownSize > tailSize
        ? `bytes=${knownSize - tailSize}-${knownSize - 1}`
        : `bytes=-${tailSize}`;
      const tail = await fetchPartial(
        url,
        tailSize,
        { Range: rangeVal, ...uaHeader },
        Math.min(4000, left),
        "tail"
      );
      if (tail) {
        const info = parseMP4Info(tail.buf, tail.totalSize || knownSize);
        if (info.fps !== null) return info;
        if (info.codec || info.audioTrackCount > 0 || info.totalSize) partialBest = partialBest ?? info;
      }
    }
  }
  return partialBest;
}

function isTikTokCdnUrl(raw: string): boolean {
  if (!raw || typeof raw !== "string") return false;
  try {
    const host = new URL(raw).hostname.toLowerCase();
    if (host.includes("tikwm.com") || host.includes("tikcdn.io") || host.includes("ssstik")) {
      return false;
    }
    return (
      host === "tiktokv.com" ||
      host.endsWith(".tiktokv.com") ||
      host.includes("tiktokcdn") ||
      host === "tiktok.com" ||
      host.endsWith(".tiktok.com") ||
      host.endsWith(".byteicdn.com") ||
      host.endsWith(".byteoversea.com") ||
      host.endsWith(".ibytedtos.com") ||
      host.endsWith(".muscdn.com") ||
      host.endsWith(".akamaized.net")
    );
  } catch {
    return false;
  }
}

// ── Gerbang & pembatas ─────────────────────────────────────────────────────
// Inspector sengaja terbuka untuk publik: landing page menjanjikannya gratis
// tanpa akun, dan ia umpan yang membawa orang mendaftar. Kalau suatu saat mau
// dikunci lagi, setel true DAN ubah teks di app/page.tsx + app/inspector/page.tsx.
const REQUIRE_LOGIN = false;

const RATE_LIMIT = 15;            // permintaan
const RATE_WINDOW_MS = 60_000;    // per menit, per user/IP
const CACHE_VERSION = 2;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const PARTIAL_CACHE_TTL_MS = 5 * 60 * 1000;
const TIME_BUDGET_MS = 8_500;     // sisakan ruang sebelum batas fungsi

/** Metadata video TikTok praktis tidak berubah, jadi hasilnya layak disimpan.
 *  Ini juga meredam beban ke tikwm.com yang bisa memblokir IP Vercel. */
async function readCache(videoId: string): Promise<Record<string, unknown> | null> {
  try {
    const adminDb = await getAdminDb();
    const snap = await adminDb.collection("inspectorCache").doc(safeDocId(videoId)).get();
    const data = snap.data();
    if (!data || data.version !== CACHE_VERSION || typeof data.cachedAt !== "number") return null;
    const ttl = typeof data.ttlMs === "number" ? data.ttlMs : CACHE_TTL_MS;
    if (Date.now() - data.cachedAt > ttl) return null;
    return (data.payload as Record<string, unknown>) ?? null;
  } catch {
    return null;
  }
}

async function writeCache(
  videoId: string,
  payload: Record<string, unknown>,
  isComplete: boolean
): Promise<void> {
  try {
    const adminDb = await getAdminDb();
    await adminDb
      .collection("inspectorCache")
      .doc(safeDocId(videoId))
      .set({
        version: CACHE_VERSION,
        cachedAt: Date.now(),
        ttlMs: isComplete ? CACHE_TTL_MS : PARTIAL_CACHE_TTL_MS,
        payload,
      });
  } catch (e) {
    console.error("inspector cache write error:", e);
  }
}

/** Hanya izinkan URL TikTok yang benar — mencegah endpoint dipakai sebagai proxy. */
function isTikTokUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return false;
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    return (
      host === "tiktok.com" ||
      host.endsWith(".tiktok.com") ||
      host === "vt.tiktok.com" ||
      host === "vm.tiktok.com"
    );
  } catch {
    return false;
  }
}

const TIKTOK_ID_RE = /(?:video|photo|user)\/(\d+)/;

function randomNumericId(len = 19): string {
  let out = "";
  for (let i = 0; i < len; i++) {
    out += Math.floor(Math.random() * 10);
  }
  return out;
}

async function resolveTikTokId(rawUrl: string, deadline: number): Promise<string | null> {
  const direct = rawUrl.match(TIKTOK_ID_RE);
  if (direct) return direct[1];

  const left = deadline - Date.now();
  if (left < 1000) return null;

  try {
    const res = await fetch(rawUrl, {
      headers: { "User-Agent": UA_MOBILE },
      redirect: "manual",
      signal: AbortSignal.timeout(Math.min(4000, left)),
    });
    const loc = res.headers.get("location") ?? "";
    const fromLoc = loc.match(TIKTOK_ID_RE)?.[1] || res.url.match(TIKTOK_ID_RE)?.[1];
    if (fromLoc) return fromLoc;

    const body = await res.text();
    return body.match(TIKTOK_ID_RE)?.[1] ?? null;
  } catch {
    return null;
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function fetchTikTokAweme(rawUrl: string, deadline: number): Promise<any | null> {
  const tikId = await resolveTikTokId(rawUrl, deadline);
  if (!tikId) return null;

  const left = deadline - Date.now();
  if (left < 1000) return null;

  const params = new URLSearchParams({
    iid: randomNumericId(),
    device_id: randomNumericId(),
    version_code: "300904",
    aweme_id: tikId,
  });

  try {
    const res = await fetch(
      `https://api22-normal-c-alisg.tiktokv.com/aweme/v1/feed/?${params.toString()}`,
      {
        method: "OPTIONS",
        headers: { "User-Agent": UA_MOBILE },
        signal: AbortSignal.timeout(Math.min(5000, left)),
      }
    );
    if (!res.ok) return null;
    const data = await res.json();
    const list = Array.isArray(data?.aweme_list) ? data.aweme_list : null;
    if (!list || list.length === 0) return null;
    return list.find((item: { aweme_id?: string }) => item?.aweme_id === tikId) ?? list[0];
  } catch {
    return null;
  }
}

// ── TikTok Web SSR & tikwm helpers ─────────────────────────────────────────
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function extractUniversalJson(html: string): any | null {
  const m = html.match(/<script\s+id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/i);
  if (!m?.[1]) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return null;
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function fetchTikTokWebVideo(rawUrl: string, deadline: number): Promise<any | null> {
  const left = deadline - Date.now();
  if (left < 1200) return null;
  try {
    const res = await fetch(rawUrl, {
      headers: {
        "User-Agent": UA,
        "Accept-Language": "en-US,en;q=0.9",
        Accept: "text/html,application/xhtml+xml",
      },
      redirect: "follow",
      signal: AbortSignal.timeout(Math.min(4500, left)),
    });
    if (!res.ok) return null;
    const html = await res.text();
    const json = extractUniversalJson(html);
    return json?.__DEFAULT_SCOPE__?.["webapp.video-detail"]?.itemInfo?.itemStruct ?? null;
  } catch {
    return null;
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function fetchTikTokWebProfile(uniqueId: string, deadline: number): Promise<any | null> {
  const clean = uniqueId.replace(/^@/, "").trim();
  if (!clean) return null;
  const left = deadline - Date.now();
  if (left < 1000) return null;
  try {
    const res = await fetch(`https://www.tiktok.com/@${encodeURIComponent(clean)}`, {
      headers: {
        "User-Agent": UA,
        "Accept-Language": "en-US,en;q=0.9",
        Accept: "text/html,application/xhtml+xml",
      },
      redirect: "follow",
      signal: AbortSignal.timeout(Math.min(3500, left)),
    });
    if (!res.ok) return null;
    const html = await res.text();
    const json = extractUniversalJson(html);
    return json?.__DEFAULT_SCOPE__?.["webapp.user-detail"]?.userInfo ?? null;
  } catch {
    return null;
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function fetchTikwmUserInfo(uniqueId: string, deadline: number): Promise<any | null> {
  const clean = uniqueId.replace(/^@/, "").trim();
  if (!clean) return null;
  const left = deadline - Date.now();
  if (left < 1000) return null;
  try {
    const res = await fetch(
      `https://www.tikwm.com/api/user/info/?unique_id=${encodeURIComponent(clean)}&web=1`,
      {
        headers: { "User-Agent": UA },
        signal: AbortSignal.timeout(Math.min(3500, left)),
      }
    );
    if (!res.ok) return null;
    const json = await res.json();
    return json?.code === 0 ? json.data ?? null : null;
  } catch {
    return null;
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function collectCdnCandidates(rawVid: any, webItem: any): CdnCandidate[] {
  const raw: CdnCandidate[] = [];
  const pushUrls = (urls: unknown, size: unknown, ua: string) => {
    if (!Array.isArray(urls)) return;
    const nSize = Number(size);
    const validSize = Number.isFinite(nSize) && nSize > 0 ? nSize : undefined;
    for (const u of urls) {
      if (typeof u === "string" && isTikTokCdnUrl(u)) {
        raw.push({ url: u, size: validSize, ua });
      }
    }
  };

  const vid = rawVid?.video;
  if (vid) {
    if (Array.isArray(vid.bit_rate)) {
      const sorted = [...vid.bit_rate].sort(
        (a, b) => (Number(b?.bit_rate) || 0) - (Number(a?.bit_rate) || 0)
      );
      for (const br of sorted) {
        pushUrls(br?.play_addr?.url_list, br?.play_addr?.data_size, UA_MOBILE);
      }
    }
    for (const key of ["play_addr", "play_addr_h264", "play_addr_bytevc1", "download_addr", "download_no_watermark_addr"]) {
      pushUrls(vid[key]?.url_list, vid[key]?.data_size, UA_MOBILE);
    }
  }

  const webVid = webItem?.video;
  if (webVid) {
    if (Array.isArray(webVid.bitrateInfo)) {
      const sorted = [...webVid.bitrateInfo].sort(
        (a, b) => (Number(b?.Bitrate) || 0) - (Number(a?.Bitrate) || 0)
      );
      for (const b of sorted) {
        pushUrls(b?.PlayAddr?.UrlList, b?.PlayAddr?.DataSize, UA);
      }
    }
    for (const key of ["playAddr", "downloadAddr"]) {
      const val = webVid[key];
      if (typeof val === "string" && isTikTokCdnUrl(val)) {
        raw.push({ url: val, ua: UA });
      } else if (val?.UrlList) {
        pushUrls(val.UrlList, val.DataSize, UA);
      }
    }
  }

  const seenUrl = new Set<string>();
  const seenHosts = new Set<string>();
  const primary: CdnCandidate[] = [];
  const secondary: CdnCandidate[] = [];

  for (const c of raw) {
    if (seenUrl.has(c.url)) continue;
    seenUrl.add(c.url);
    let host = "";
    try { host = new URL(c.url).hostname.toLowerCase(); } catch { host = c.url; }
    if (!seenHosts.has(host)) {
      seenHosts.add(host);
      primary.push(c);
    } else {
      secondary.push(c);
    }
  }
  return [...primary, ...secondary].slice(0, 4);
}

function normalizeCodec(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const v = raw.toLowerCase().trim();
  if (!v) return null;
  if (v.includes("265") || v.includes("hevc") || v.includes("bytevc1") || v === "hvc1" || v === "hev1") return "H.265";
  if (v.includes("264") || v.includes("avc")) return "H.264";
  if (v.includes("av01") || v === "av1") return "AV1";
  if (v.includes("vp9") || v.includes("vp09")) return "VP9";
  return null;
}

function pickCount(...vals: unknown[]): number | null {
  for (const v of vals) {
    if (v === null || v === undefined || v === "") continue;
    const n = Number(v);
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return null;
}

function positiveNum(v: unknown): number | null {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

// ── Main handler ───────────────────────────────────────────────────────────
export async function GET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (REQUIRE_LOGIN && !user) {
    return NextResponse.json(
      { ok: false, error: "Silakan masuk untuk memakai Inspector." },
      { status: 401 }
    );
  }

  const rateKey =
    user?.uid ||
    req.headers.get("x-forwarded-for")?.split(",")[0].trim() ||
    req.headers.get("x-real-ip") ||
    "anon";
  if (await rateLimited(rateKey, RATE_LIMIT, RATE_WINDOW_MS)) {
    return NextResponse.json(
      { ok: false, error: "Terlalu banyak permintaan. Coba lagi sebentar lagi." },
      { status: 429 }
    );
  }

  const { searchParams } = new URL(req.url);
  const url = searchParams.get("url");
  if (!url) return NextResponse.json({ ok: false, error: "URL diperlukan" }, { status: 400 });
  if (url.length > 512 || !isTikTokUrl(url)) {
    return NextResponse.json({ ok: false, error: "URL TikTok tidak valid." }, { status: 400 });
  }

  const videoIdMatch = url.match(/video\/(\d+)/);
  const videoId = videoIdMatch?.[1] ?? null;

  if (videoId) {
    const cached = await readCache(videoId);
    if (cached) return NextResponse.json({ ok: true, data: cached, cached: true });
  }

  const deadline = Date.now() + TIME_BUDGET_MS;

  try {
    // ── Phase 1: run ALL metadata sources in parallel ─────────────────────
    const authorIdFromUrl = url.match(/@([^/?#]+)/)?.[1] ?? null;

    const scraperPromise = fetchTikTokAweme(url, deadline);
    const webVideoPromise = fetchTikTokWebVideo(url, deadline);
    const tikwmPromise = fetch(
      `https://www.tikwm.com/api/?url=${encodeURIComponent(url)}&count=1&cursor=0&web=1&hd=1`,
      { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(4500) }
    ).then(r => r.json()).catch(() => null);
    const oembedPromise = fetch(
      `https://www.tiktok.com/oembed?url=${encodeURIComponent(url)}`,
      { headers: { "User-Agent": "Mozilla/5.0 (compatible; Googlebot/2.1)" }, next: { revalidate: 60 } }
    ).then(r => { if (!r.ok) throw new Error(`oEmbed ${r.status}`); return r.json(); }).catch(() => null);

    const initialWebProfilePromise = authorIdFromUrl
      ? fetchTikTokWebProfile(authorIdFromUrl, deadline)
      : Promise.resolve(null);
    const initialTikwmUserPromise = authorIdFromUrl
      ? fetchTikwmUserInfo(authorIdFromUrl, deadline)
      : Promise.resolve(null);

    const [rawVidRes, webItemRes, tkRawRes, oDataRes, initWebProfile, initTikwmUser] = await Promise.all([
      scraperPromise.catch(() => null),
      webVideoPromise.catch(() => null),
      tikwmPromise,
      oembedPromise,
      initialWebProfilePromise,
      initialTikwmUserPromise,
    ]);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rawVid: any = rawVidRes;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const webItem: any = webItemRes;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const tkData: any = tkRawRes?.code === 0 && tkRawRes?.data ? tkRawRes.data : null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const oData: any = oDataRes;

    if (!oData && !rawVid && !webItem && !tkData) {
      throw new Error("Gagal mengambil data dari semua sumber.");
    }

    const author = rawVid?.author ?? {};
    const resolvedAuthorId: string | null =
      author.unique_id ||
      webItem?.author?.uniqueId ||
      tkData?.author?.unique_id ||
      oData?.author_id ||
      authorIdFromUrl ||
      null;

    // ── Phase 2: CDN MP4 inspection (+ creator profile fallback for short URLs)
    const cdnCandidates = collectCdnCandidates(rawVid, webItem);
    const mp4InfoPromise = cdnCandidates.length > 0
      ? inspectMP4FromCDN(cdnCandidates, deadline)
      : Promise.resolve(null);

    const needShortUrlCreator =
      !authorIdFromUrl &&
      Boolean(resolvedAuthorId) &&
      pickCount(webItem?.authorStats?.followerCount) === null &&
      deadline - Date.now() >= 1800;

    const [mp4Info, fallbackWebProfile, fallbackTikwmUser] = await Promise.all([
      mp4InfoPromise.catch(() => null),
      needShortUrlCreator && resolvedAuthorId
        ? fetchTikTokWebProfile(resolvedAuthorId, deadline)
        : Promise.resolve(null),
      needShortUrlCreator && resolvedAuthorId
        ? fetchTikwmUserInfo(resolvedAuthorId, deadline)
        : Promise.resolve(null),
    ]);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const webProfile: any = initWebProfile ?? fallbackWebProfile;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const tikwmUser: any = initTikwmUser ?? fallbackTikwmUser;

    // ── Extract metadata ───────────────────────────────────────────────────
    const video = rawVid?.video;
    const stats = rawVid?.statistics ?? {};
    const webVideo = webItem?.video;
    const webStats = webItem?.stats ?? {};
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bestBr: any = Array.isArray(video?.bit_rate) && video.bit_rate.length > 0
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ? [...video.bit_rate].sort((a: any, b: any) => (Number(b?.bit_rate) || 0) - (Number(a?.bit_rate) || 0))[0]
      : null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const webBestBr: any = Array.isArray(webVideo?.bitrateInfo) && webVideo.bitrateInfo.length > 0
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ? [...webVideo.bitrateInfo].sort((a: any, b: any) => (Number(b?.Bitrate) || 0) - (Number(a?.Bitrate) || 0))[0]
      : null;

    const width: number | null =
      positiveNum(video?.width) ??
      positiveNum(webVideo?.width) ??
      mp4Info?.width ??
      positiveNum(tkData?.width);
    const height: number | null =
      positiveNum(video?.height) ??
      positiveNum(webVideo?.height) ??
      mp4Info?.height ??
      positiveNum(tkData?.height);
    const durationMs = positiveNum(video?.duration);
    const duration: number | null = durationMs
      ? Math.round(durationMs / 1000)
      : (positiveNum(webVideo?.duration) ?? positiveNum(tkData?.duration));

    const region: string | null = rawVid?.region || webItem?.locationCreated || tkData?.region || null;
    const createTime: number | null = positiveNum(rawVid?.create_time) ?? positiveNum(webItem?.createTime) ?? positiveNum(tkData?.create_time);
    const desc: string | null = rawVid?.desc || webItem?.desc || tkData?.title || null;
    const ratio: string | null = video?.ratio || webVideo?.ratio || null;

    const codecType: string | null =
      mp4Info?.codec ||
      normalizeCodec(webBestBr?.CodecType || webVideo?.codecType) ||
      (bestBr?.is_bytevc1 === 1 || video?.is_bytevc1 === 1
        ? "H.265"
        : bestBr?.is_bytevc1 === 2
          ? "AV1"
          : (bestBr || video?.play_addr_h264 || video?.play_addr ? "H.264" : null));

    const apiFpsCandidates = [
      ...(Array.isArray(video?.bit_rate)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ? video.bit_rate.map((b: any) => Number(b?.FPS ?? b?.fps))
        : []),
      ...(Array.isArray(webVideo?.bitrateInfo)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ? webVideo.bitrateInfo.map((b: any) => Number(b?.FPS ?? b?.fps))
        : []),
    ].filter((n) => Number.isFinite(n) && n >= 1 && n <= 240);
    const apiFps = apiFpsCandidates.length > 0 ? Math.max(...apiFpsCandidates) : null;
    const fps: number | null = mp4Info?.fps ?? apiFps;

    // Dual audio = 120fps TikTok processing tier ("Dapur Kita" trick)
    const hasDualAudio: boolean =
      (Array.isArray(video?.bit_rate_audio) && video.bit_rate_audio.length > 0) ||
      (mp4Info?.audioTrackCount ?? 0) >= 2;
    const tiktokTier: number | null = hasDualAudio ? 120 : null;

    // ── Creator stats ──────────────────────────────────────────────────────
    const isVerified = Boolean(
      webItem?.author?.verified === true ||
      webProfile?.user?.verified === true ||
      tikwmUser?.user?.verified === true ||
      (typeof author.custom_verify === "string" && author.custom_verify.trim().length > 0) ||
      (typeof author.enterprise_verify_reason === "string" && author.enterprise_verify_reason.trim().length > 0)
    );
    const creatorBio: string | null =
      author.signature ||
      webItem?.author?.signature ||
      webProfile?.user?.signature ||
      tikwmUser?.user?.signature ||
      null;
    const creatorRegion: string | null =
      author.region || rawVid?.region || webItem?.locationCreated || tkData?.region || null;

    const followerCount = pickCount(
      webItem?.authorStats?.followerCount,
      webProfile?.stats?.followerCount,
      tikwmUser?.stats?.followerCount,
      tikwmUser?.user_info?.follower_count,
      positiveNum(author.follower_count)
    );
    const followingCount = pickCount(
      webItem?.authorStats?.followingCount,
      webProfile?.stats?.followingCount,
      tikwmUser?.stats?.followingCount,
      tikwmUser?.user_info?.following_count,
      positiveNum(author.following_count)
    );
    const videoCount = pickCount(
      webItem?.authorStats?.videoCount,
      webProfile?.stats?.videoCount,
      tikwmUser?.stats?.videoCount,
      tikwmUser?.user_info?.aweme_count,
      positiveNum(author.aweme_count)
    );
    const totalLikes = pickCount(
      webItem?.authorStats?.heartCount,
      webItem?.authorStats?.heart,
      webProfile?.stats?.heartCount,
      webProfile?.stats?.heart,
      tikwmUser?.stats?.heartCount,
      tikwmUser?.stats?.heart,
      tikwmUser?.user_info?.total_favorited,
      positiveNum(author.total_favorited)
    );

    const fileSize: number | null =
      positiveNum(bestBr?.play_addr?.data_size) ??
      positiveNum(video?.play_addr?.data_size) ??
      positiveNum(video?.play_addr_h264?.data_size) ??
      positiveNum(video?.download_addr?.data_size) ??
      positiveNum(webBestBr?.PlayAddr?.DataSize) ??
      mp4Info?.totalSize ??
      positiveNum(tkData?.hd_size) ??
      positiveNum(tkData?.size);

    let bitrateKbps: number | null =
      positiveNum(bestBr?.bit_rate) ? Math.round(Number(bestBr.bit_rate) / 1000) :
      positiveNum(webBestBr?.Bitrate) ? Math.round(Number(webBestBr.Bitrate) / 1000) :
      positiveNum(webVideo?.bitrate) ? Math.round(Number(webVideo.bitrate) / 1000) :
      null;
    if (!bitrateKbps && fileSize && duration && duration > 0) {
      bitrateKbps = Math.round((fileSize * 8) / (duration * 1000));
    }

    // ── Streaming quality ──────────────────────────────────────────────────
    let browserQ = ratio, phoneQ = ratio;
    if (!browserQ && (width || height)) {
      const shortSide = width && height ? Math.min(width, height) : (height ?? width ?? 0);
      if      (shortSide >= 1080) { browserQ = "1080p"; phoneQ = "1080p"; }
      else if (shortSide >= 720)  { browserQ = "720p";  phoneQ = "720p"; }
      else if (shortSide >= 540)  { browserQ = "540p";  phoneQ = "540p"; }
      else                        { browserQ = "360p";  phoneQ = "360p"; }
    }

    // ── Engagement ─────────────────────────────────────────────────────────
    const views     = pickCount(stats.play_count, webStats.playCount, tkData?.play_count);
    const likes     = pickCount(stats.digg_count, webStats.diggCount, tkData?.digg_count);
    const comments  = pickCount(stats.comment_count, webStats.commentCount, tkData?.comment_count);
    const shares    = pickCount(stats.share_count, webStats.shareCount, tkData?.share_count);
    const favorites = pickCount(stats.collect_count, webStats.collectCount, tkData?.collect_count);
    const downloads = pickCount(stats.download_count);

    // ER is only valid when: views > 0 AND at least one interaction metric exists
    const hasInteractions = (likes ?? 0) + (comments ?? 0) + (shares ?? 0) + (favorites ?? 0) > 0;
    const erValid = !!(views && views > 0 && hasInteractions);

    let engagementRate: number | null = null;
    let erBreakdown: { likesRate: number; commentsRate: number; sharesRate: number; favoritesRate: number; downloadsRate: number } | null = null;

    if (erValid && views) {
      const pct = (n: number | null) => Math.round(((n ?? 0) / views!) * 10000) / 100;
      const likesRate     = pct(likes);
      const commentsRate  = pct(comments);
      const sharesRate    = pct(shares);
      const favoritesRate = pct(favorites);
      const downloadsRate = pct(downloads);
      engagementRate = Math.round((likesRate + commentsRate + sharesRate + favoritesRate) * 100) / 100;
      erBreakdown = { likesRate, commentsRate, sharesRate, favoritesRate, downloadsRate };
    }

    const resolvedVideoId =
      videoId ||
      (rawVid?.aweme_id ? String(rawVid.aweme_id) : null) ||
      (webItem?.id ? String(webItem.id) : null) ||
      (tkData?.id ? String(tkData.id) : null);

    const payload = {
        title:            desc             || oData?.title          || null,
        author_name:      author.nickname  || webItem?.author?.nickname || webProfile?.user?.nickname || tkData?.author?.nickname || oData?.author_name || null,
        author_url:       oData?.author_url || (resolvedAuthorId ? `https://www.tiktok.com/@${resolvedAuthorId}` : null),
        author_id:        resolvedAuthorId,
        author_avatar:    author.avatar_medium?.url_list?.[0] || webItem?.author?.avatarMedium || webProfile?.user?.avatarMedium || tkData?.author?.avatar || null,
        thumbnail_url:    oData?.thumbnail_url || webVideo?.cover || webVideo?.originCover || video?.cover?.url_list?.[0] || video?.origin_cover?.url_list?.[0] || tkData?.cover || null,
        thumbnail_width:  oData?.thumbnail_width                    || null,
        thumbnail_height: oData?.thumbnail_height                   || null,
        provider_name: "TikTok",
        // Video specs — fps from REAL TikTok CDN (not re-encoding proxies)
        width, height, duration,
        fps,           // physical FPS parsed from TikTok CDN MP4 stts
        tiktokTier,    // 120 if dual audio track (Dapur Kita trick) detected
        bitrateKbps, fileSize, codecType,
        definition: ratio,
        region, createTime,
        videoId: resolvedVideoId,
        embedUrl: resolvedVideoId ? `https://www.tiktok.com/embed/v2/${resolvedVideoId}` : null,
        // Streaming quality
        browserQ, phoneQ,
        // Engagement
        views, likes, comments, favorites, shares, downloads,
        engagementRate, erBreakdown,  // erBreakdown is null when not valid
        // Creator quick stats
        creatorStats: {
          isVerified,
          bio: creatorBio,
          region: creatorRegion,
          followerCount,
          followingCount,
          videoCount,
          totalLikes,
        },
    };

    // Tulis cache tanpa menahan respons. Cache parsial berumur pendek (5 menit).
    if (resolvedVideoId) {
      const isComplete = fps !== null && followerCount !== null;
      void writeCache(resolvedVideoId, payload, isComplete);
    }

    return NextResponse.json({ ok: true, data: payload });
  } catch (e: unknown) {
    // Detail hanya untuk log server — pesan asli bisa memuat URL CDN internal
    // dan jejak kegagalan library pihak ketiga.
    console.error("inspector error:", e);
    return NextResponse.json({ ok: false, error: "Gagal mengambil data video." }, { status: 500 });
  }
}
