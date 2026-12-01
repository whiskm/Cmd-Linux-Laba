import { marked, type Token, type Tokens } from 'marked';

export type ArticleGroup = 'basics' | 'core' | 'extra';

export interface Article {
  /** Имя файла без расширения, оно же адрес `#/docs/<slug>`. */
  slug: string;
  title: string;
  section: string;
  order: number;
  summary: string;
  group: ArticleGroup;
  /** Команда, к которой относится статья (для отключения дополнительных команд). */
  command?: string;
  body: string;
}

const files = import.meta.glob('/content/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

function parseFrontmatter(raw: string): { meta: Record<string, string>; body: string } {
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(raw);
  if (!m) return { meta: {}, body: raw };
  const meta: Record<string, string> = {};
  for (const line of m[1].split('\n')) {
    const i = line.indexOf(':');
    if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return { meta, body: raw.slice(m[0].length) };
}

export const ARTICLES: Article[] = Object.entries(files)
  .map(([path, raw]) => {
    const { meta, body } = parseFrontmatter(raw);
    const slug = path.split('/').pop()!.replace(/\.md$/, '').replace(/^\d+-/, '');
    return {
      slug,
      title: meta.title ?? slug,
      section: meta.section ?? 'Прочее',
      order: Number(meta.order ?? 100),
      summary: meta.summary ?? '',
      group: (meta.group ?? 'core') as ArticleGroup,
      command: meta.command,
      body,
    };
  })
  .sort((a, b) => a.order - b.order);

export const bySlug = (slug: string) => ARTICLES.find((a) => a.slug === slug);
export const byCommand = (cmd: string) => ARTICLES.find((a) => a.command === cmd);

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

marked.use({
  gfm: true,
  renderer: {
    code({ text, lang }: Tokens.Code) {
      if (lang === 'sh') {
        // Каждая команда получает кнопку «Попробовать», которая подставляет её в терминал.
        const rows = text
          .split('\n')
          .filter((l) => l.trim())
          .map((l) => {
            const [cmd, ...comment] = l.split(/\s+#\s/);
            const note = comment.length ? `<span class="cmd-note"># ${esc(comment.join(' # '))}</span>` : '';
            return `<div class="cmd-row"><code class="cmd"><span class="cmd-dollar" aria-hidden="true">$ </span>${esc(cmd.trimEnd())}</code>${note}<button type="button" class="try" data-try="${esc(cmd.trimEnd())}">Попробовать</button></div>`;
          })
          .join('');
        return `<div class="cmd-block">${rows}</div>`;
      }
      return `<pre class="out"><code>${esc(text)}</code></pre>`;
    },
  },
});

/** HTML статьи. Раздел «Типичные ошибки» оборачивается, чтобы его можно было скрыть в настройках. */
export function renderArticle(a: Article): string {
  const html = marked.parse(a.body, { async: false }) as string;
  return html.replace(/(<h2[^>]*>Типичные ошибки<\/h2>)([\s\S]*?)(?=<h2|$)/, '<section class="pitfalls">$1$2</section>');
}

/* ---------------- Статья для `man` в терминале ---------------- */

const B = '\x1b[1m';
const Y = '\x1b[1;33m';
const G = '\x1b[32m';
const D = '\x1b[2m';
const R = '\x1b[0m';

function inline(text: string): string {
  return text
    .replace(/`([^`]+)`/g, `${G}$1${R}`)
    .replace(/\*\*([^*]+)\*\*/g, `${B}$1${R}`)
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function tokenText(t: Token): string {
  switch (t.type) {
    case 'heading':
      return `\n${t.depth <= 2 ? Y : B}${inline((t as Tokens.Heading).text)}${R}\n`;
    case 'paragraph':
      return '  ' + inline((t as Tokens.Paragraph).text).replace(/\n/g, '\n  ') + '\n';
    case 'code': {
      const c = t as Tokens.Code;
      return c.text
        .split('\n')
        .map((l) => (c.lang === 'sh' ? `    ${G}$ ${l}${R}` : `    ${D}${l}${R}`))
        .join('\n') + '\n';
    }
    case 'list':
      return (t as Tokens.List).items.map((i) => '  • ' + inline(i.text).replace(/\n/g, '\n    ')).join('\n') + '\n';
    case 'table': {
      const tb = t as Tokens.Table;
      const w = Math.max(...tb.rows.map((r) => inline(r[0].text).replace(/\x1b\[[0-9;]*m/g, '').length), 4);
      return tb.rows
        .map((r) => {
          const first = inline(r[0].text);
          const pad = ' '.repeat(Math.max(w - first.replace(/\x1b\[[0-9;]*m/g, '').length, 0) + 3);
          return `    ${first}${pad}${r.slice(1).map((c) => inline(c.text)).join('   ')}`;
        })
        .join('\n') + '\n';
    }
    case 'blockquote':
      return '  │ ' + inline((t as Tokens.Blockquote).text).replace(/\n/g, '\n  │ ') + '\n';
    case 'space':
      return '';
    default:
      return 'text' in t && typeof t.text === 'string' ? inline(t.text) + '\n' : '';
  }
}

/** Статья методички в виде текста для терминала. */
export function manText(cmd: string): string | null {
  const a = byCommand(cmd);
  if (!a) return null;
  const head = `${B}${a.title}${R}: ${a.summary}\n`;
  const body = marked
    .lexer(a.body)
    .map(tokenText)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');
  return head + body + `\n${D}Эта статья есть на вкладке «Методичка».${R}\n`;
}
