import { useEffect, useState } from 'preact/hooks';
import { DEFAULT_HOST, DEFAULT_USER } from './core/initial';
import { EXTRA_NAMES } from './core/commands';
import type { ExamMode, ExamSummary } from './exam/session';

/** localStorage может быть недоступен (приватный режим, запрет cookie). Тогда данные живут до перезагрузки. */
export const storage = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string) {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* квота или запрет: работаем без сохранения */
    }
  },
  remove(key: string) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* нет доступа */
    }
  },
};

export class Store<T> {
  private value: T;
  private listeners = new Set<(v: T) => void>();

  constructor(
    private key: string,
    private defaults: T,
    merge: (saved: unknown, defaults: T) => T = (s, d) => ({ ...d, ...(s as object) }),
  ) {
    const raw = storage.get(key);
    let v = defaults;
    if (raw) {
      try {
        v = merge(JSON.parse(raw), defaults);
      } catch {
        v = defaults;
      }
    }
    this.value = v;
  }

  get(): T {
    return this.value;
  }

  set(next: T | ((prev: T) => T)) {
    this.value = typeof next === 'function' ? (next as (p: T) => T)(this.value) : next;
    storage.set(this.key, JSON.stringify(this.value));
    for (const fn of this.listeners) fn(this.value);
  }

  reset() {
    this.set(this.defaults);
  }

  subscribe(fn: (v: T) => void) {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }
}

export function useStore<T>(s: Store<T>): T {
  const [v, setV] = useState(s.get());
  useEffect(() => s.subscribe(setV), [s]);
  return v;
}

/* ---------------- Настройки ---------------- */

export type Theme = 'system' | 'light' | 'dark';
export type TermScheme = 'aubergine' | 'classic' | 'solarized' | 'paper';

export interface Settings {
  theme: Theme;
  termScheme: TermScheme;
  fontSize: number;
  user: string;
  host: string;
  beep: boolean;
  showTree: boolean;
  keyBar: boolean;
  extras: Record<string, boolean>;
  exam: {
    count: number;
    mode: ExamMode;
    timer: boolean;
    minutes: number;
    level: 1 | 2 | 3;
    topics: string[];
    treeInExam: boolean;
  };
  showPitfalls: boolean;
}

export const CORE_TOPICS = ['mkdir', 'touch', 'echo', 'cat', 'nano', 'vim', 'rmdir', 'rm', 'shred', 'cp', 'rsync'];

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  termScheme: 'aubergine',
  fontSize: 15,
  user: DEFAULT_USER,
  host: DEFAULT_HOST,
  beep: false,
  showTree: true,
  keyBar: false,
  extras: Object.fromEntries(EXTRA_NAMES.map((n) => [n, true])),
  exam: { count: 10, mode: 'train', timer: true, minutes: 15, level: 2, topics: CORE_TOPICS, treeInExam: false },
  showPitfalls: true,
};

export const settings = new Store<Settings>('cll.settings', DEFAULT_SETTINGS, (saved, d) => {
  const s = (saved ?? {}) as Partial<Settings>;
  return { ...d, ...s, extras: { ...d.extras, ...(s.extras ?? {}) }, exam: { ...d.exam, ...(s.exam ?? {}) } };
});

export const USER_RE = /^[a-z_][a-z0-9_-]{0,31}$/;
export const HOST_RE = /^[a-zA-Z0-9][a-zA-Z0-9-]{0,62}$/;

/** Включена ли команда с учётом переключателей дополнительных команд. */
export function commandEnabled(name: string): boolean {
  const ex = settings.get().extras;
  return !(name in ex) || ex[name];
}

/* ---------------- Статистика ---------------- */

export interface StatsData {
  exams: ExamSummary[];
  /** Команды, введённые в свободной практике: число запусков и ошибок. */
  practice: Record<string, { runs: number; errors: number }>;
}

export const stats = new Store<StatsData>('cll.stats', { exams: [], practice: {} });

export function addExam(s: ExamSummary) {
  stats.set((p) => ({ ...p, exams: [...p.exams, s].slice(-300) }));
}

export function addPractice(name: string, ok: boolean) {
  stats.set((p) => {
    const cur = p.practice[name] ?? { runs: 0, errors: 0 };
    return { ...p, practice: { ...p.practice, [name]: { runs: cur.runs + 1, errors: cur.errors + (ok ? 0 : 1) } } };
  });
}

/* ---------------- Экспорт и импорт ---------------- */

const ALL_KEYS = ['cll.settings', 'cll.stats', 'cll.fs', 'cll.history', 'cll.cwd'];

export function exportAll(): string {
  const out: Record<string, unknown> = { app: 'cmd-linux-laba', version: 1, exportedAt: new Date().toISOString() };
  for (const k of ALL_KEYS) {
    const v = storage.get(k);
    if (v === null) continue;
    try {
      out[k] = JSON.parse(v);
    } catch {
      /* повреждённая запись не попадает в экспорт */
    }
  }
  return JSON.stringify(out, null, 2);
}

/** Возвращает текст ошибки или `null`. После успешного импорта страница перезагружается. */
export function importAll(text: string): string | null {
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(text);
  } catch {
    return 'Файл не является JSON.';
  }
  if (data.app !== 'cmd-linux-laba') return 'Это не файл экспорта тренажёра.';
  for (const k of ALL_KEYS) {
    if (!(k in data)) continue;
    storage.set(k, JSON.stringify(data[k]));
  }
  return null;
}

export function wipeAll() {
  for (const k of ALL_KEYS) storage.remove(k);
}
