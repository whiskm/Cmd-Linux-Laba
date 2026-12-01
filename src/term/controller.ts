import { FitAddon } from '@xterm/addon-fit';
import { Terminal, type ITheme } from '@xterm/xterm';
import type { EditorRequest, Shell, ShellIO } from '../core/shell';

type Mode = 'cmd' | 'line' | 'stdin';
const EOF = Symbol('eof');

interface Reader {
  prompt: string;
  buf: string;
  cur: number;
  mode: Mode;
  resolve: (v: string | null | typeof EOF) => void;
}

const ANSI_RE = /\x1b\[[0-9;?]*[A-Za-z]/g;
const visibleLen = (s: string) => s.replace(ANSI_RE, '').length;
const KEY_RE = /^(\x1b\[[0-9;]*[A-Za-z~]|\x1bO[A-Za-z]|\x1b[bfd\x7f]|\x1b|[\s\S])/;

function commonPrefix(list: string[]): string {
  if (!list.length) return '';
  let p = list[0];
  for (const s of list) while (!s.startsWith(p)) p = p.slice(0, -1);
  return p;
}

export interface TermOptions {
  fontSize: number;
  theme: ITheme;
}

/**
 * Связывает xterm.js с оболочкой: редактор строки (курсор, история, Tab, Ctrl-сочетания),
 * чтение ввода для `cat` и вопросов `rm`, вызов редакторов nano и vim.
 */
export class TermController implements ShellIO {
  term: Terminal;
  private fit = new FitAddon();
  shell: Shell | null = null;
  onEditor: ((req: EditorRequest) => Promise<void>) | null = null;
  onBeep: (() => void) | null = null;
  /** Вызывается после каждой выполненной строки. */
  afterCommand: (() => void) | null = null;
  private reader: Reader | null = null;
  private pending = '';
  private drawnCur = 0;
  private atLineStart = true;
  private histIdx = 0;
  private draft = '';
  private lastWasTab = false;
  private queuedInput: string | null = null;
  private running = false;
  private disposed = false;
  private ro: ResizeObserver | null = null;

  constructor(
    private el: HTMLElement,
    opts: TermOptions,
  ) {
    this.term = new Terminal({
      fontFamily: '"JetBrains Mono", ui-monospace, Menlo, Consolas, monospace',
      fontSize: opts.fontSize,
      lineHeight: 1.2,
      cursorBlink: true,
      convertEol: true,
      scrollback: 3000,
      theme: opts.theme,
      allowProposedApi: false,
    });
    this.term.loadAddon(this.fit);
    this.term.open(el);
    this.term.onData((d) => this.input(d));
    this.ro = new ResizeObserver(() => this.refit());
    this.ro.observe(el);
    this.refit();
  }

  refit() {
    if (this.disposed || !this.el.offsetWidth || !this.el.offsetHeight) return;
    try {
      this.fit.fit();
    } catch {
      /* контейнер скрыт */
    }
  }

  setOptions(o: Partial<TermOptions>) {
    if (o.fontSize) this.term.options.fontSize = o.fontSize;
    if (o.theme) this.term.options.theme = o.theme;
    this.refit();
  }

  focus() {
    this.term.focus();
  }

  dispose() {
    this.disposed = true;
    this.ro?.disconnect();
    this.term.dispose();
    this.reader?.resolve(null);
  }

  /** Главный цикл: приглашение, ввод строки, выполнение. */
  async run(shell: Shell) {
    this.shell = shell;
    if (this.running) return;
    this.running = true;
    while (!this.disposed) {
      const line = await this.read(shell.prompt(), 'cmd');
      if (this.disposed) break;
      if (typeof line !== 'string') continue;
      await shell.execute(line);
      this.afterCommand?.();
    }
  }

  /* ---------------- ShellIO ---------------- */

  write(s: string) {
    if (!s) return;
    this.term.write(s);
    this.atLineStart = s.endsWith('\n');
  }

  clear() {
    this.term.write('\x1b[H\x1b[2J\x1b[3J');
    this.term.clear();
    this.atLineStart = true;
  }

  async readLine(prompt: string): Promise<string | null> {
    const v = await this.read(prompt, 'line');
    return typeof v === 'string' ? v : null;
  }

  async readStdin(onLine: (line: string) => void): Promise<'eof' | 'int'> {
    for (;;) {
      const v = await this.read('', 'stdin');
      if (v === null) return 'int';
      if (v === EOF) return 'eof';
      onLine(v);
    }
  }

  openEditor(req: EditorRequest): Promise<void> {
    // Клавиши, нажатые до появления редактора, предназначались ему, а не следующей команде.
    this.pending = '';
    return this.onEditor ? this.onEditor(req) : Promise.resolve();
  }

  cols() {
    return this.term.cols;
  }

  /* ---------------- Внешние действия ---------------- */

  /** Подставляет команду в строку ввода (кнопка «Попробовать»). */
  setInput(text: string) {
    const r = this.reader;
    if (!r || r.mode !== 'cmd') {
      this.queuedInput = text;
      return;
    }
    r.buf = text;
    r.cur = text.length;
    this.render();
  }

  /** Печатает сообщение над строкой ввода, не ломая её. */
  notify(text: string) {
    const msg = text.endsWith('\n') ? text : text + '\n';
    const r = this.reader;
    if (!r) {
      if (!this.atLineStart) this.write('\n');
      this.write(msg);
      return;
    }
    this.moveToStart();
    this.term.write('\x1b[J' + msg);
    this.drawnCur = 0;
    this.render();
  }

  /** Клавиши с экранной панели. */
  sendKey(data: string) {
    this.input(data);
    this.focus();
  }

  /* ---------------- Редактор строки ---------------- */

  private read(prompt: string, mode: Mode): Promise<string | null | typeof EOF> {
    return new Promise((resolve) => {
      if (!this.atLineStart && mode !== 'line') this.term.write('\r\n');
      this.atLineStart = true;
      this.reader = { prompt, buf: '', cur: 0, mode, resolve };
      this.drawnCur = 0;
      this.histIdx = this.shell?.history.length ?? 0;
      this.draft = '';
      this.term.write(prompt);
      this.atLineStart = !prompt;
      if (mode === 'cmd' && this.queuedInput !== null) {
        this.reader.buf = this.queuedInput;
        this.reader.cur = this.queuedInput.length;
        this.queuedInput = null;
        this.render();
      }
      queueMicrotask(() => this.pump());
    });
  }

  private input(data: string) {
    this.pending += data;
    this.pump();
  }

  private pump() {
    while (this.pending && this.reader) {
      const m = KEY_RE.exec(this.pending)!;
      this.pending = this.pending.slice(m[0].length);
      this.key(m[0]);
    }
    // Ввод, пришедший во время выполнения команды, ждёт следующего приглашения (до 4 КБ).
    if (this.pending.length > 4096) this.pending = '';
  }

  private finish(v: string | null | typeof EOF, echo: string) {
    const r = this.reader!;
    r.cur = r.buf.length;
    this.render();
    this.term.write(echo);
    this.atLineStart = echo.endsWith('\n') || (echo === '' && !r.prompt && !r.buf);
    this.reader = null;
    r.resolve(v);
  }

  private key(k: string) {
    const r = this.reader!;
    const wasTab = this.lastWasTab;
    this.lastWasTab = false;
    switch (k) {
      case '\r':
      case '\n':
        this.finish(r.buf, '\r\n');
        return;
      case '\x03':
        this.finish(null, '^C\r\n');
        return;
      case '\x04':
        if (r.mode === 'stdin') {
          if (r.buf) {
            const line = r.buf;
            this.finish(line, '\r\n');
            this.pending = '\x04' + this.pending;
          } else this.finish(EOF, '');
          return;
        }
        if (r.cur < r.buf.length) this.edit(r.buf.slice(0, r.cur) + r.buf.slice(r.cur + 1), r.cur);
        return;
      case '\x7f':
      case '\b':
        if (r.cur > 0) this.edit(r.buf.slice(0, r.cur - 1) + r.buf.slice(r.cur), r.cur - 1);
        else this.onBeep?.();
        return;
      case '\x1b[3~':
        if (r.cur < r.buf.length) this.edit(r.buf.slice(0, r.cur) + r.buf.slice(r.cur + 1), r.cur);
        return;
      case '\x1b[D':
      case '\x02':
        if (r.cur > 0) this.edit(r.buf, r.cur - 1);
        return;
      case '\x1b[C':
      case '\x06':
        if (r.cur < r.buf.length) this.edit(r.buf, r.cur + 1);
        return;
      case '\x1b[H':
      case '\x1bOH':
      case '\x1b[1~':
      case '\x01':
        this.edit(r.buf, 0);
        return;
      case '\x1b[F':
      case '\x1bOF':
      case '\x1b[4~':
      case '\x05':
        this.edit(r.buf, r.buf.length);
        return;
      case '\x1b[1;5D':
      case '\x1bb': {
        const m = /\S+\s*$/.exec(r.buf.slice(0, r.cur));
        this.edit(r.buf, m ? m.index : 0);
        return;
      }
      case '\x1b[1;5C':
      case '\x1bf': {
        const m = /^\s*\S+/.exec(r.buf.slice(r.cur));
        this.edit(r.buf, r.cur + (m ? m[0].length : r.buf.length - r.cur));
        return;
      }
      case '\x15':
        this.edit(r.buf.slice(r.cur), 0);
        return;
      case '\x0b':
        this.edit(r.buf.slice(0, r.cur), r.cur);
        return;
      case '\x17':
      case '\x1b\x7f': {
        const m = /\S*\s*$/.exec(r.buf.slice(0, r.cur))!;
        this.edit(r.buf.slice(0, m.index) + r.buf.slice(r.cur), m.index);
        return;
      }
      case '\x0c':
        if (r.mode !== 'cmd') return;
        this.term.write('\x1b[H\x1b[2J');
        this.drawnCur = 0;
        this.render();
        return;
      case '\x1b[A':
      case '\x10':
        if (r.mode === 'cmd') this.history(-1);
        return;
      case '\x1b[B':
      case '\x0e':
        if (r.mode === 'cmd') this.history(1);
        return;
      case '\t':
        if (r.mode === 'cmd') this.complete(wasTab);
        this.lastWasTab = true;
        return;
    }
    if (k.startsWith('\x1b') || k < ' ') return;
    this.edit(r.buf.slice(0, r.cur) + k + r.buf.slice(r.cur), r.cur + k.length);
  }

  private edit(buf: string, cur: number) {
    const r = this.reader!;
    r.buf = buf;
    r.cur = cur;
    this.render();
  }

  private history(dir: number) {
    const h = this.shell?.history ?? [];
    const r = this.reader!;
    if (this.histIdx === h.length) this.draft = r.buf;
    const next = Math.min(Math.max(this.histIdx + dir, 0), h.length);
    if (next === this.histIdx) return this.onBeep?.();
    this.histIdx = next;
    const text = next === h.length ? this.draft : h[next];
    this.edit(text, text.length);
  }

  private complete(listAll: boolean) {
    const sh = this.shell;
    const r = this.reader!;
    if (!sh) return;
    const before = r.buf.slice(0, r.cur);
    const token = /[^\s;|&<>]*$/.exec(before)![0];
    const head = before.slice(0, before.length - token.length);
    const isCmd = /^\s*$|[;|&]\s*$/.test(head);
    let cands: string[];
    if (isCmd && !token.includes('/')) {
      cands = sh
        .available()
        .map((c) => c.name)
        .filter((n) => n.startsWith(token))
        .sort()
        .map((n) => n + ' ');
    } else {
      const slash = token.lastIndexOf('/');
      const dirPart = slash >= 0 ? token.slice(0, slash + 1) : '';
      const base = token.slice(slash + 1);
      const dirAbs = sh.resolve(dirPart || '.');
      cands = sh.fs
        .list(dirAbs)
        .filter((n) => n.startsWith(base) && (base.startsWith('.') || !n.startsWith('.')))
        .map((n) => dirPart + n + (sh.fs.isDir(dirAbs + '/' + n) ? '/' : ' '));
    }
    if (!cands.length) return this.onBeep?.();
    const insert = (s: string) => this.edit(head + s + r.buf.slice(r.cur), head.length + s.length);
    if (cands.length === 1) return insert(cands[0]);
    const prefix = commonPrefix(cands.map((c) => c.replace(/[ /]$/, '')));
    if (prefix.length > token.length) return insert(prefix);
    if (!listAll) return this.onBeep?.();
    // Повторный Tab: показать варианты под строкой и перерисовать ввод.
    const shown = cands.map((c) => {
      const t = c.trimEnd();
      const name = t.endsWith('/') ? t.slice(0, -1).split('/').pop() + '/' : t.split('/').pop()!;
      return name;
    });
    r.cur = r.buf.length;
    this.render();
    this.term.write('\r\n' + shown.join('  ') + '\r\n');
    this.drawnCur = 0;
    r.cur = head.length + token.length;
    this.render();
  }

  /** Переводит курсор в начало строки приглашения. */
  private moveToStart() {
    const r = this.reader;
    if (!r) return;
    const row = Math.floor((visibleLen(r.prompt) + this.drawnCur) / this.term.cols);
    this.term.write((row > 0 ? `\x1b[${row}A` : '') + '\r');
  }

  /** Перерисовывает приглашение и ввод с учётом переноса длинных строк. */
  private render() {
    const r = this.reader;
    if (!r) return;
    const cols = this.term.cols;
    const plen = visibleLen(r.prompt);
    const oldRow = Math.floor((plen + this.drawnCur) / cols);
    let s = (oldRow > 0 ? `\x1b[${oldRow}A` : '') + '\r\x1b[J' + r.prompt + r.buf;
    const end = plen + r.buf.length;
    if (end > 0 && end % cols === 0) s += ' \r';
    const endRow = Math.floor(end / cols);
    const target = plen + r.cur;
    const tRow = Math.floor(target / cols);
    const tCol = target % cols;
    if (endRow > tRow) s += `\x1b[${endRow - tRow}A`;
    s += '\r' + (tCol ? `\x1b[${tCol}C` : '');
    this.term.write(s);
    this.drawnCur = r.cur;
  }
}
