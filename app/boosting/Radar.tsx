import styles from "./Radar.module.css";

/**
 * Latar hero untuk kategori yang belum dibuka (CS2): layar radar dengan
 * garis sapu berputar, cincin jarak, dan "blip" yang menyala bergantian.
 * Murni CSS (tanpa JS) dan aria-hidden.
 */
const BLIPS: [number, number, number][] = [
  [62, 30, 0.4], [28, 64, 1.6], [74, 70, 2.5], [40, 22, 3.3], [55, 82, 4.1],
];

export default function Radar() {
  return (
    <div className={styles.radar} aria-hidden="true">
      <div className={styles.scope}>
        <span className={`${styles.ring} ${styles.r1}`} />
        <span className={`${styles.ring} ${styles.r2}`} />
        <span className={`${styles.ring} ${styles.r3}`} />
        <span className={styles.axisH} />
        <span className={styles.axisV} />
        <span className={styles.sweep} />
        {BLIPS.map(([x, y, d], i) => (
          <span key={i} className={styles.blip} style={{ left: `${x}%`, top: `${y}%`, animationDelay: `${d}s` }} />
        ))}
        <span className={styles.ping} />
      </div>
    </div>
  );
}
