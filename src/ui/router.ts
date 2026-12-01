import { useEffect, useState } from 'preact/hooks';

export type Tab = 'terminal' | 'exam' | 'docs' | 'stats' | 'settings';
export const TABS: { id: Tab; label: string }[] = [
  { id: 'terminal', label: 'Терминал' },
  { id: 'exam', label: 'Зачёт' },
  { id: 'docs', label: 'Методичка' },
  { id: 'stats', label: 'Статистика' },
  { id: 'settings', label: 'Настройки' },
];

export interface Route {
  tab: Tab;
  /** Остаток пути, например имя статьи методички. */
  rest: string[];
}

export function parseHash(h = location.hash): Route {
  const parts = h.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  const tab = (TABS.find((t) => t.id === parts[0])?.id ?? 'terminal') as Tab;
  return { tab, rest: parts.slice(1) };
}

export function go(path: string) {
  location.hash = '#/' + path;
}

export function useRoute(): Route {
  const [r, setR] = useState(parseHash());
  useEffect(() => {
    const on = () => setR(parseHash());
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return r;
}
