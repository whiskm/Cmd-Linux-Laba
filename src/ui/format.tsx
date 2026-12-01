import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';

export function fmtDuration(ms: number, clock = false): string {
  const total = Math.round(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  if (clock) return `${m}:${String(s).padStart(2, '0')}`;
  if (m === 0) return `${s} с`;
  return `${m} мин ${s} с`;
}

export function fmtDate(ms: number): string {
  return new Date(ms).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/** Код с кнопкой копирования по клику. */
export function Code({ children }: { children: ComponentChildren }) {
  const [copied, setCopied] = useState(false);
  const text = String(children);
  return (
    <code
      class={`copyable ${copied ? 'is-copied' : ''}`}
      title="Нажмите, чтобы скопировать"
      onClick={() => {
        navigator.clipboard?.writeText(text).then(
          () => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
          },
          () => {},
        );
      }}
    >
      {children}
    </code>
  );
}
