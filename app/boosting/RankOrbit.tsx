"use client";
import Image from "next/image";
import { useEffect, useRef } from "react";
import { useFxLevel } from "@/components/fx/useFxLevel";
import { TIERS, TIER_LABEL, tierIcon } from "@/lib/boosting";
import styles from "./RankOrbit.module.css";

/**
 * Ikon 9 tier rank yang mengorbit pelan mengelilingi judul hero dalam cincin
 * 3D (elips miring). Yang di depan lebih besar & terang, yang di belakang
 * kecil & redup. Ikon meredup saat melintas di kolom teks supaya judul tetap
 * terbaca. Cincin sedikit miring mengikuti kursor.
 *
 * Hanya menulis transform & opacity (GPU). Berhenti saat hero tidak terlihat
 * atau tab disembunyikan; posisi statis di level "off".
 */
export default function RankOrbit() {
  const level = useFxLevel();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const items = Array.from(el.querySelectorAll<HTMLElement>("[data-orb]"));
    const n = items.length;
    const ring = el.querySelector<HTMLElement>("[data-ring]");
    let raf = 0, visible = true, angle = 0, last = performance.now();
    let tx = 0, ty = 0, cx = 0, cy = 0;

    const place = () => {
      const w = el.clientWidth, h = el.clientHeight;
      const rx = Math.min(620, w * (w <= 700 ? 0.4 : 0.46)), ry = w <= 700 ? 150 : Math.min(250, h * 0.36);
      const tilt = 0.32 + cy * 0.12;          // seberapa "miring" cincinnya
      if (ring) { ring.style.width = `${rx * 2}px`; ring.style.height = `${ry * tilt * 2}px`; }
      items.forEach((it, i) => {
        const a = angle + (i / n) * Math.PI * 2;
        const depth = Math.sin(a);              // -1 belakang … 1 depan
        const x = Math.cos(a) * rx + cx * 30 * depth;
        const y = depth * ry * tilt + Math.sin(a * 2 + angle) * 6;
        const front = (depth + 1) / 2;          // 0..1
        const s = 0.55 + front * 0.75;
        // redup saat di kolom teks (|x| kecil)
        // (di HP orbit ada di atas judul, jadi tidak perlu diredupkan)
        const side = w <= 700 ? 1 : Math.min(1, Math.abs(x) / (rx * 0.62));
        const op = (0.18 + front * 0.82) * (0.25 + side * 0.75);
        it.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) scale(${s.toFixed(3)})`;
        it.style.opacity = op.toFixed(3);
        it.style.zIndex = String(Math.round(front * 100));
        it.dataset.front = front > 0.82 && side > 0.55 ? "1" : "0";
      });
    };

    if (level === "off") { place(); return; }

    const onMove = (e: PointerEvent) => {
      tx = (e.clientX / innerWidth - 0.5) * 2;
      ty = (e.clientY / innerHeight - 0.5) * 2;
    };
    if (level === "full") addEventListener("pointermove", onMove, { passive: true });
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; });
    io.observe(el);

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!visible || document.hidden) return;
      angle += dt * 0.16;
      const k = 1 - Math.exp(-dt * 2.5);
      cx += (tx - cx) * k; cy += (ty - cy) * k;
      place();
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); io.disconnect(); removeEventListener("pointermove", onMove); };
  }, [level]);

  return (
    <div ref={ref} className={styles.orbit} aria-hidden="true">
      <span className={styles.ring} data-ring />
      {TIERS.map((t) => (
        <div key={t} data-orb className={styles.orb}>
          <Image src={tierIcon(t)} alt="" width={88} height={88} className={styles.icon} priority={t === "radiant"} />
          <span className={styles.name}>{TIER_LABEL[t]}</span>
        </div>
      ))}
    </div>
  );
}
