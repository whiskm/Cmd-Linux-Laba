import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { ARTICLES, bySlug, renderArticle, type Article } from '../docs/content';
import { commandEnabled, settings, useStore } from '../store';
import { tryInTerminal } from './bus';

function visible(a: Article) {
  return !a.command || a.group !== 'extra' || commandEnabled(a.command);
}

function sections(list: Article[]) {
  const map = new Map<string, Article[]>();
  for (const a of list) {
    if (!map.has(a.section)) map.set(a.section, []);
    map.get(a.section)!.push(a);
  }
  return [...map.entries()];
}

const plainText = (md: string) =>
  md
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/```\w*/g, ''))
    .replace(/[#*`|>-]/g, ' ')
    .replace(/\s+/g, ' ');

export function DocsView({ active, slug }: { active: boolean; slug?: string }) {
  const s = useStore(settings);
  const list = useMemo(() => ARTICLES.filter(visible), [s.extras]);
  const [query, setQuery] = useState('');
  const current = slug === 'cheatsheet' ? null : (bySlug(slug ?? '') ?? list[0]);
  const isCheat = slug === 'cheatsheet';
  const body = useRef<HTMLDivElement>(null);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return null;
    return list
      .map((a) => {
        const text = plainText(a.body);
        const inTitle = a.title.toLowerCase().includes(q) || a.summary.toLowerCase().includes(q);
        const at = text.toLowerCase().indexOf(q);
        if (!inTitle && at < 0) return null;
        const snippet = at >= 0 ? '…' + text.slice(Math.max(at - 40, 0), at + q.length + 60).trim() + '…' : a.summary;
        return { a, snippet, score: inTitle ? 0 : 1 };
      })
      .filter((x): x is { a: Article; snippet: string; score: number } => !!x)
      .sort((x, y) => x.score - y.score);
  }, [query, list]);

  useEffect(() => {
    if (active) body.current?.scrollTo?.(0, 0);
    window.scrollTo?.(0, 0);
  }, [slug, active]);

  const onClick = (e: MouseEvent) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button.try');
    if (btn?.dataset.try) tryInTerminal(btn.dataset.try);
  };

  const idx = current ? list.indexOf(current) : -1;
  const prev = idx > 0 ? list[idx - 1] : null;
  const next = idx >= 0 && idx < list.length - 1 ? list[idx + 1] : null;

  return (
    <section class={`view view-docs ${active ? '' : 'is-hidden'}`} aria-hidden={!active}>
      <nav class="docs-nav" aria-label="Статьи методички">
        <input class="docs-search" type="search" placeholder="Поиск: команда или слово" value={query} onInput={(e) => setQuery((e.target as HTMLInputElement).value)} aria-label="Поиск по методичке" />
        {sections(list).map(([sec, arts]) => (
          <div class="docs-sec" key={sec}>
            <h3>{sec}</h3>
            <ul>
              {arts.map((a) => (
                <li key={a.slug}>
                  <a href={`#/docs/${a.slug}`} class={current?.slug === a.slug && !isCheat ? 'is-active' : ''} onClick={() => setQuery('')}>
                    {a.command ? <code>{a.title}</code> : a.title}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
        <div class="docs-sec">
          <ul>
            <li>
              <a href="#/docs/cheatsheet" class={isCheat ? 'is-active' : ''}>
                Шпаргалка для печати
              </a>
            </li>
          </ul>
        </div>
      </nav>

      <div class={`docs-body ${s.showPitfalls ? '' : 'hide-pitfalls'}`} ref={body} onClick={onClick}>
        {results ? (
          <div class="search-results">
            <h1>Поиск: {query}</h1>
            {results.length ? (
              <ul>
                {results.map(({ a, snippet }) => (
                  <li key={a.slug}>
                    <a href={`#/docs/${a.slug}`} onClick={() => setQuery('')}>
                      {a.title}
                    </a>
                    <p>{snippet}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p>Ничего не найдено. Проверьте написание или поищите по имени команды, например rsync.</p>
            )}
          </div>
        ) : isCheat ? (
          <Cheatsheet list={list} />
        ) : current ? (
          <article class="article">
            <header>
              <p class="article-sec">{current.section}</p>
              <h1>{current.command ? <code>{current.title}</code> : current.title}</h1>
              <p class="article-sum">{current.summary}</p>
            </header>
            <div class="prose" dangerouslySetInnerHTML={{ __html: renderArticle(current) }} />
            <footer class="article-foot">
              {prev ? <a href={`#/docs/${prev.slug}`}>Назад: {prev.title}</a> : <span />}
              {next ? <a href={`#/docs/${next.slug}`}>Дальше: {next.title}</a> : <span />}
            </footer>
          </article>
        ) : null}
      </div>
    </section>
  );
}

/** Таблица «Синтаксис» каждой статьи собирается в одну страницу. */
function Cheatsheet({ list }: { list: Article[] }) {
  const rows = list.filter((a) => a.command);
  return (
    <article class="article cheatsheet">
      <header>
        <h1>Шпаргалка</h1>
        <p class="article-sum">Все команды методички на одной странице. Для печати нажмите Ctrl+P.</p>
        <button type="button" class="ghost no-print" onClick={() => print()}>
          Распечатать
        </button>
      </header>
      {sections(rows).map(([sec, arts]) => (
        <section key={sec} class="cheat-sec">
          <h2>{sec}</h2>
          <table>
            <tbody>
              {arts.flatMap((a) =>
                cheatLines(a).map(([cmd, what], i) => (
                  <tr key={a.slug + i}>
                    <td>
                      <code>{cmd}</code>
                    </td>
                    <td>{what}</td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
        </section>
      ))}
    </article>
  );
}

/** Строки шпаргалки берутся из блока ```sh с комментариями после `#` в разделе «Шпаргалка» статьи. */
function cheatLines(a: Article): [string, string][] {
  const m = /<!--\s*cheat\s*-->\s*```sh\n([\s\S]*?)```/.exec(a.body);
  if (!m) return [[a.title, a.summary]];
  return m[1]
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => {
      const [cmd, ...rest] = l.split(/\s+#\s/);
      return [cmd.trim(), rest.join(' # ')];
    });
}
