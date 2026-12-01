import { useEffect } from 'preact/hooks';
import { settings, useStore } from './store';
import { DocsView } from './ui/DocsView';
import { ExamView } from './ui/ExamView';
import { TABS, useRoute } from './ui/router';
import { REPO_URL, SettingsView } from './ui/SettingsView';
import { StatsView } from './ui/StatsView';
import { TerminalView } from './ui/TerminalView';

function useTheme() {
  const s = useStore(settings);
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const dark = s.theme === 'dark' || (s.theme === 'system' && mq.matches);
      document.documentElement.dataset.theme = dark ? 'dark' : 'light';
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#1a1420' : '#f1eff4');
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [s.theme]);
}

export function App() {
  useTheme();
  const route = useRoute();
  useEffect(() => {
    const label = TABS.find((t) => t.id === route.tab)?.label;
    document.title = `Cmd Linux Laba: ${label}`;
  }, [route.tab]);

  return (
    <div class="app">
      <header class="topbar">
        <a class="brand" href="#/terminal" aria-label="Cmd Linux Laba, на главную">
          <span class="brand-prompt">laba</span>
          <span class="brand-sep">:~$</span>
          <span class="brand-cursor" aria-hidden="true" />
        </a>
        <nav class="tabs" aria-label="Разделы">
          {TABS.map((t) => (
            <a key={t.id} href={`#/${t.id}`} class={route.tab === t.id ? 'is-active' : ''} aria-current={route.tab === t.id ? 'page' : undefined}>
              {t.label}
            </a>
          ))}
        </nav>
        <a class="repo" href={REPO_URL} target="_blank" rel="noopener" title="Исходный код на GitHub">
          <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true">
            <path
              fill="currentColor"
              d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"
            />
          </svg>
          <span>GitHub</span>
        </a>
      </header>
      <main class="main">
        <TerminalView active={route.tab === 'terminal'} />
        <ExamView active={route.tab === 'exam'} />
        {route.tab === 'docs' && <DocsView active slug={route.rest[0]} />}
        {route.tab === 'stats' && <StatsView active />}
        {route.tab === 'settings' && <SettingsView active />}
      </main>
    </div>
  );
}
