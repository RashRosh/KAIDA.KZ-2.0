import { KaidaMark } from './KaidaMark';
import styles from './kaida-pulse-loader.module.css';

type KaidaPulseLoaderProps = {
  mode?: 'loop' | 'welcome-beat';
  label?: string;
  decorative?: boolean;
  hideMark?: boolean;
  pulseActive?: boolean;
  dissolveSurface?: boolean;
  className?: string;
};

export function KaidaPulseLoader({
  mode = 'loop',
  label,
  decorative = false,
  hideMark = false,
  pulseActive = true,
  dissolveSurface = false,
  className,
}: KaidaPulseLoaderProps) {
  const motion = mode === 'welcome-beat' ? styles.welcome : styles.loop;

  return (
    <div
      className={[
        styles.stage,
        motion,
        !pulseActive && styles.quiet,
        dissolveSurface && styles.dissolve,
        className,
      ].filter(Boolean).join(' ')}
      role={decorative ? undefined : 'status'}
      aria-label={decorative ? undefined : label}
      aria-hidden={decorative || undefined}
    >
      <span className={styles.surface} aria-hidden="true" />
      <span className={styles.glow} aria-hidden="true" />
      <span className={styles.ring} aria-hidden="true" />
      <span className={styles.ring} aria-hidden="true" />
      <span className={styles.ring} aria-hidden="true" />
      {!hideMark && <KaidaMark className={styles.mark} arcClassName={styles.arc} />}
    </div>
  );
}
