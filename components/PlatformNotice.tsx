"use client";
import Link from "next/link";
import { useEffect, useId, useRef } from "react";
import { useLang } from "@/lib/lang";
import styles from "./PlatformNotice.module.css";

type LenisControl = { stop?: () => void; start?: () => void };

/**
 * Popup pemberitahuan yang muncul sekali setiap kali website dibuka (memuat
 * ulang / membuka sesi baru), tidak muncul ulang saat berpindah rute di dalam
 * aplikasi. Dibangun dengan <dialog> top-layer native serta sakelar ID | EN.
 */
export default function PlatformNotice() {
  const { lang, setLang } = useLang();
  const id = lang === "id";
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const shownRef = useRef(false);

  // Sinkronkan close/cancel dengan Lenis + fallback light-dismiss untuk browser
  // yang belum mendukung atribut `closedby="any"`.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const onClose = () => {
      dialog.returnValue = "";
      (window as unknown as { __lenis?: LenisControl }).__lenis?.start?.();
    };
    dialog.addEventListener("close", onClose);

    const hasClosedBy = "closedBy" in HTMLDialogElement.prototype;
    const onClick = (e: MouseEvent) => {
      if (e.target !== dialog) return;
      const r = dialog.getBoundingClientRect();
      const inside =
        r.top <= e.clientY &&
        e.clientY <= r.top + r.height &&
        r.left <= e.clientX &&
        e.clientX <= r.left + r.width;
      if (!inside) dialog.close();
    };
    if (!hasClosedBy) dialog.addEventListener("click", onClick);

    return () => {
      dialog.removeEventListener("close", onClose);
      if (!hasClosedBy) dialog.removeEventListener("click", onClick);
      (window as unknown as { __lenis?: LenisControl }).__lenis?.start?.();
    };
  }, []);

  // Tampilkan otomatis tiap web dibuka; bila intro landing sedang berjalan,
  // tunggu tirai selesai agar tidak menumpuk di atas animasi pembuka.
  useEffect(() => {
    if (shownRef.current) return;
    const dialog = dialogRef.current;
    if (!dialog) return;

    let cancelled = false;
    let openTimer: ReturnType<typeof setTimeout> | undefined;
    let safetyTimer: ReturnType<typeof setTimeout> | undefined;
    let observer: MutationObserver | undefined;

    const openDialog = () => {
      if (cancelled || shownRef.current || dialog.open) return;
      shownRef.current = true;
      (window as unknown as { __lenis?: LenisControl }).__lenis?.stop?.();
      dialog.showModal();
    };

    const scheduleOpen = (delayMs: number) => {
      clearTimeout(openTimer);
      openTimer = setTimeout(openDialog, delayMs);
    };

    const html = document.documentElement;
    const waitingIntro = window.location.pathname === "/" && !html.dataset.introSeen;

    if (waitingIntro) {
      observer = new MutationObserver(() => {
        if (html.dataset.introSeen) {
          observer?.disconnect();
          clearTimeout(safetyTimer);
          scheduleOpen(220);
        }
      });
      observer.observe(html, { attributes: true, attributeFilter: ["data-intro-seen"] });
      safetyTimer = setTimeout(() => {
        observer?.disconnect();
        scheduleOpen(0);
      }, 4200);
    } else {
      scheduleOpen(180);
    }

    return () => {
      cancelled = true;
      clearTimeout(openTimer);
      clearTimeout(safetyTimer);
      observer?.disconnect();
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-labelledby={titleId}
      data-lenis-prevent
      {...({ closedby: "any" } as Record<string, string>)}
    >
      <div className={styles.panel}>
        <div className={styles.topRow}>
          <div className={styles.eyebrow}>
            <span className={styles.dot} aria-hidden="true" />
            <span>{id ? "Pemberitahuan Layanan" : "Service Notice"}</span>
          </div>

          <div className={styles.controls}>
            <button
              type="button"
              className={styles.langToggle}
              onClick={() => setLang(id ? "en" : "id")}
              aria-label={id ? "Ganti bahasa ke Inggris" : "Switch language to Indonesian"}
            >
              <span className={id ? styles.langActive : styles.langInactive}>ID</span>
              <span className={styles.langSep}>|</span>
              <span className={!id ? styles.langActive : styles.langInactive}>EN</span>
            </button>

            <button
              type="button"
              className={styles.closeBtn}
              aria-label={id ? "Tutup pemberitahuan" : "Close notice"}
              onClick={() => dialogRef.current?.close()}
            >
              ×
            </button>
          </div>
        </div>

        <h1 id={titleId} className={styles.title}>
          {id ? "Pembaruan Sistem & Dinamika Platform" : "System Updates & Platform Dynamics"}
        </h1>

        <div className={styles.rule} />

        <div className={styles.body}>
          {id ? (
            <>
              <p>
                Seluruh metode optimasi, patch, maupun boost bekerja menyesuaikan cara sistem pemrosesan TikTok
                berjalan saat ini. Seiring pembaruan rutin pada infrastruktur TikTok, metode apa pun memiliki
                kemungkinan untuk disesuaikan atau diperbaiki (di-patch) oleh pihak TikTok sewaktu-waktu.
              </p>
              <p>
                Tim UNWANTED LABS senantiasa memantau perubahan tersebut secara berkala dan berupaya menghadirkan
                pembaruan metode secepat mungkin apabila terjadi penyesuaian di sisi platform.
              </p>
            </>
          ) : (
            <>
              <p>
                Every optimization, patch, and boost method operates alongside how TikTok&apos;s processing pipeline
                works today. As TikTok routinely updates its infrastructure, any method may eventually be adjusted or
                patched on TikTok&apos;s side at any time.
              </p>
              <p>
                The UNWANTED LABS team continuously monitors these changes and works to roll out updated methods as
                quickly as possible whenever platform adjustments occur.
              </p>
            </>
          )}
        </div>

        <div className={styles.note}>
          {id
            ? "Anda dapat memantau kondisi engine terkini beserta riwayat pembaruannya kapan saja melalui halaman Status."
            : "You can check the live engine condition and recent updates anytime on the Status page."}
        </div>

        <div className={styles.actions}>
          <Link
            href="/status"
            className="btn btn-ghost"
            onClick={() => dialogRef.current?.close()}
          >
            {id ? "Lihat Status Engine" : "View Engine Status"}
          </Link>
          <form method="dialog">
            <button type="submit" value="ack" autoFocus className="btn">
              {id ? "Saya Mengerti" : "I Understand"}
            </button>
          </form>
        </div>
      </div>
    </dialog>
  );
}
