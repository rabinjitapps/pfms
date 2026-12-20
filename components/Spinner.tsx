import styles from './Spinner.module.css';

/** Small rotating ring. Inherits the surrounding text colour. */
export function Spinner({ size = 16 }: { size?: number }) {
  return (
    <span
      className={styles.spinner}
      style={{ width: size, height: size, borderWidth: Math.max(2, Math.round(size / 8)) }}
      aria-hidden="true"
    />
  );
}

/** Centred loader with a message, for a page or a large card while data loads. */
export function PageLoader({ label = 'Loading…', fullscreen = false }: { label?: string; fullscreen?: boolean }) {
  return (
    <div
      className={`${styles.pageLoader} ${fullscreen ? styles.fullscreen : ''}`}
      role="status"
      aria-live="polite"
    >
      <Spinner size={34} />
      <span>{label}</span>
    </div>
  );
}

/** Compact loader for the bottom of a list or inside a modal. */
export function InlineLoader({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className={styles.inline} role="status" aria-live="polite">
      <Spinner size={16} />
      <span>{label}</span>
    </div>
  );
}

/** Button label shown while saving: spinner + text. */
export function BusyLabel({ text }: { text: string }) {
  return (
    <span className={styles.busy}>
      <Spinner size={14} />
      {text}
    </span>
  );
}

/** Small bar shown above content that is being refreshed in the background. */
export function RefreshBar({ label = 'Updating…' }: { label?: string }) {
  return (
    <div className={styles.refreshBar} role="status" aria-live="polite">
      <Spinner size={12} />
      {label}
    </div>
  );
}
