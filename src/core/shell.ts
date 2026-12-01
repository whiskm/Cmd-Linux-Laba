import { ERR_TEXT, isErr, VFS, type Err } from './fs';
import { parse, type Pipeline, type RedirOp, type Word } from './parser';
import { normalize, resolve, tildify } from './path';
import { homeOf } from './initial';

/** Запись о выполненной простой команде. По ним зачёт проверяет способ выполнения задания. */
export interface CmdRecord {
  name: string;
  args: string[];
  cwd: string;
  exit: number;
  /** Аргументы, не похожие на опции, в виде абсолютных путей. */
  paths: string[];
  redirs: { op: RedirOp; path: string }[];
  line: string;
}

export interface EditorRequest {
  kind: 'nano' | 'vim';
  /** Абсолютный путь или `null`, если файл не указан. */
  path: string | null;
  /** Имя файла для заголовка редактора. */
  display: string;
  content: string;
  isNew: boolean;
  /** Сохраняет текст. Возвращает текст ошибки или `null`. `path` задаётся, если имя ввели в редакторе. */
  save(content: string, path?: string): string | null;
}

/** То, что терминал предоставляет оболочке. */
export interface ShellIO {
  write(s: string): void;
  clear(): void;
  /** Читает строку с приглашением. `null` означает Ctrl-C. */
  readLine(prompt: string): Promise<string | null>;
  /** Читает строки до Ctrl-D (`eof`) или Ctrl-C (`int`). */
  readStdin(onLine: (line: string) => void): Promise<'eof' | 'int'>;
  openEditor(req: EditorRequest): Promise<void>;
  cols(): number;
}

export interface Ctx {
  sh: Shell;
  fs: VFS;
  name: string;
  args: string[];
  /** Вход из конвейера или `<`. `null`, если вход идёт с клавиатуры. */
  stdin: string | null;
  /** Вывод попадает в терминал (без перенаправления и конвейера). */
  tty: boolean;
  out(s: string): void;
  err(s: string): void;
  resolve(p: string): string;
  /** Сообщение об ошибке ФС в формате coreutils. */
  fail(prefix: string, e: Err): void;
}

export type CommandGroup = 'core' | 'extra' | 'service';

export interface Command {
  name: string;
  group: CommandGroup;
  /** Однострочное описание для `help`. */
  summary: string;
  /** Текст для `--help`. */
  usage: string;
  run(ctx: Ctx): number | Promise<number>;
}

export interface ShellOptions {
  fs: VFS;
  user: string;
  host: string;
  commands: Map<string, Command>;
  io: ShellIO;
  /** Доступна ли команда (дополнительные можно отключить в настройках). */
  enabled?: (name: string) => boolean;
  /** Команды, запрещённые в текущем контексте, с причиной. */
  blocked?: Map<string, string>;
}

const VAR_ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=/;

export class Shell {
  fs: VFS;
  user: string;
  host: string;
  cwd: string;
  oldpwd: string | null = null;
  history: string[] = [];
  lastExit = 0;
  commands: Map<string, Command>;
  io: ShellIO;
  enabled: (name: string) => boolean;
  blocked: Map<string, string>;
  vars: Record<string, string> = {};
  onExec: ((recs: CmdRecord[], line: string) => void) | null = null;
  /** Текст статьи методички для `man` с цветовыми кодами терминала. */
  manual: ((name: string) => string | null) | null = null;
  /** Вызывается командой `reset`. */
  onReset: (() => void) | null = null;

  constructor(o: ShellOptions) {
    this.fs = o.fs;
    this.user = o.user;
    this.host = o.host;
    this.commands = o.commands;
    this.io = o.io;
    this.enabled = o.enabled ?? (() => true);
    this.blocked = o.blocked ?? new Map();
    this.cwd = this.fs.isDir(this.home) ? this.home : '/';
  }

  get home() {
    return homeOf(this.user);
  }

  env(): Record<string, string> {
    return {
      HOME: this.home,
      USER: this.user,
      LOGNAME: this.user,
      HOSTNAME: this.host,
      PWD: this.cwd,
      OLDPWD: this.oldpwd ?? '',
      SHELL: '/bin/bash',
      PATH: '/usr/local/bin:/usr/bin:/bin',
      ...this.vars,
      '?': String(this.lastExit),
    };
  }

  prompt(): string {
    return `\x1b[1;32m${this.user}@${this.host}\x1b[0m:\x1b[1;34m${tildify(this.cwd, this.home)}\x1b[0m$ `;
  }

  /** Команда существует и включена. */
  has(name: string): boolean {
    const c = this.commands.get(name);
    return !!c && (c.group !== 'extra' || this.enabled(name));
  }

  available(): Command[] {
    const seen = new Set<Command>();
    for (const [n, c] of this.commands) if (this.has(n)) seen.add(c);
    return [...seen];
  }

  resolve(p: string) {
    return resolve(this.cwd, p, this.home);
  }

  addHistory(line: string) {
    if (line.trim() && this.history[this.history.length - 1] !== line) this.history.push(line);
    if (this.history.length > 500) this.history.shift();
  }

  async execute(line: string): Promise<CmdRecord[]> {
    const recs: CmdRecord[] = [];
    if (!line.trim()) return recs;
    this.addHistory(line);
    const parsed = parse(line, this.env());
    if (!parsed.ok) {
      this.io.write(`bash: ${parsed.error}\n`);
      this.lastExit = 2;
      recs.push({ name: '', args: [], cwd: this.cwd, exit: 2, paths: [], redirs: [], line });
    } else {
      let prevOp: string | null = null;
      for (const item of parsed.list) {
        const skip = (prevOp === '&&' && this.lastExit !== 0) || (prevOp === '||' && this.lastExit === 0);
        if (!skip) await this.runPipeline(item.pipeline, line, recs);
        prevOp = item.next;
      }
    }
    this.onExec?.(recs, line);
    return recs;
  }

  /** Раскрывает `~` и маски `* ? [...]`. Маска без совпадений остаётся как есть, как в bash. */
  expandWord(w: Word): string[] {
    let { text, quoted } = w;
    if (text[0] === '~' && !quoted[0] && (text.length === 1 || text[1] === '/')) {
      text = this.home + text.slice(1);
      quoted = [...Array(this.home.length).fill(true), ...quoted.slice(1)];
    }
    const hasGlob = [...text].some((c, i) => !quoted[i] && (c === '*' || c === '?' || c === '['));
    if (hasGlob) {
      const found = this.glob(text, quoted);
      if (found.length) return found;
    }
    return [text];
  }

  private glob(text: string, quoted: boolean[]): string[] {
    const abs = text.startsWith('/');
    const segs: { s: string; q: boolean[] }[] = [];
    let start = 0;
    for (let i = 0; i <= text.length; i++) {
      if (i === text.length || text[i] === '/') {
        if (i > start) segs.push({ s: text.slice(start, i), q: quoted.slice(start, i) });
        start = i + 1;
      }
    }
    // Каждый кандидат: [абсолютный путь, путь в том виде, как его напишет пользователь].
    let cur: [string, string][] = [[abs ? '/' : this.cwd, abs ? '/' : '']];
    for (const { s, q } of segs) {
      const re = segRegex(s, q);
      const next: [string, string][] = [];
      for (const [a, shown] of cur) {
        const sep = shown === '' || shown.endsWith('/') ? '' : '/';
        if (!re) {
          next.push([normalize(a + '/' + s), shown + sep + s]);
          continue;
        }
        for (const name of this.fs.list(a)) {
          if (name.startsWith('.') && !s.startsWith('.')) continue;
          if (re.test(name)) next.push([normalize(a + '/' + name), shown + sep + name]);
        }
      }
      cur = next;
    }
    const trailing = text.endsWith('/') ? '/' : '';
    return cur.filter(([a]) => this.fs.exists(a) && (!trailing || this.fs.isDir(a))).map(([, s]) => s + trailing).sort();
  }

  private async runPipeline(p: Pipeline, line: string, recs: CmdRecord[]) {
    let input: string | null = null;
    for (let i = 0; i < p.cmds.length; i++) {
      const cmd = p.cmds[i];
      const isLast = i === p.cmds.length - 1;
      let argv = cmd.words.flatMap((w) => this.expandWord(w));

      // Присваивания `NAME=value` перед командой или вместо неё.
      while (argv.length && VAR_ASSIGN.test(argv[0])) {
        const [k, v] = argv[0].split(/=(.*)/s, 2);
        if (argv.length === 1) this.vars[k] = v;
        argv = argv.slice(1);
      }

      const rec: CmdRecord = { name: argv[0] ?? '', args: argv.slice(1), cwd: this.cwd, exit: 0, paths: [], redirs: [], line };
      rec.paths = rec.args.filter((a) => !a.startsWith('-') || a === '-').map((a) => this.resolve(a));

      // Перенаправления.
      let outFile: { path: string; append: boolean } | null = null;
      let errFile: { path: string; append: boolean } | null = null;
      let stdin: string | null = input;
      let redirFailed = false;
      for (const r of cmd.redirs) {
        const targets = this.expandWord(r.target);
        if (targets.length !== 1) {
          this.io.write(`bash: ${r.target.text}: ambiguous redirect\n`);
          redirFailed = true;
          break;
        }
        const path = this.resolve(targets[0]);
        rec.redirs.push({ op: r.op, path });
        if (r.op === '<') {
          const data = this.fs.readFile(path);
          if (isErr(data)) {
            this.io.write(`bash: ${targets[0]}: ${ERR_TEXT[data]}\n`);
            redirFailed = true;
            break;
          }
          stdin = data;
          continue;
        }
        const append = r.op === '>>' || r.op === '2>>';
        if (path === '/dev/null') {
          if (r.op === '2>' || r.op === '2>>' || r.op === '&>') errFile = { path, append };
          if (r.op === '>' || r.op === '>>' || r.op === '&>') outFile = { path, append };
          continue;
        }
        // Как в bash, файл создаётся или обнуляется до запуска команды.
        const e = this.fs.writeFile(path, '', { append: true });
        const e2 = !e && !append ? this.fs.writeFile(path, '') : null;
        if (e || e2) {
          this.io.write(`bash: ${targets[0]}: ${ERR_TEXT[(e || e2) as Err]}\n`);
          redirFailed = true;
          break;
        }
        if (r.op === '2>' || r.op === '2>>' || r.op === '&>') errFile = { path, append: true };
        if (r.op === '>' || r.op === '>>' || r.op === '&>') outFile = { path, append: true };
      }

      let outBuf = '';
      let errBuf = '';
      const toTerm = !outFile && isLast;
      const ctx: Ctx = {
        sh: this,
        fs: this.fs,
        name: rec.name,
        args: rec.args,
        stdin,
        tty: toTerm,
        out: (s) => {
          if (toTerm) this.io.write(s);
          else outBuf += s;
        },
        err: (s) => {
          if (errFile) errBuf += s;
          else this.io.write(s);
        },
        resolve: (x) => this.resolve(x),
        fail: (prefix, e) => ctx.err(`${prefix}: ${ERR_TEXT[e]}\n`),
      };

      if (redirFailed) rec.exit = 1;
      else if (!rec.name) rec.exit = 0;
      else rec.exit = await this.runOne(ctx);

      const write = (f: { path: string; append: boolean } | null, data: string) => {
        if (f && data && f.path !== '/dev/null') this.fs.writeFile(f.path, data, { append: true });
      };
      write(outFile, outBuf);
      write(errFile, errBuf);
      input = outFile ? '' : outBuf;
      this.lastExit = rec.exit;
      if (rec.name || cmd.redirs.length) recs.push(rec);
    }
  }

  private async runOne(ctx: Ctx): Promise<number> {
    const name = ctx.name;
    const c = this.commands.get(name);
    if (!c || !this.has(name)) {
      ctx.err(`${name}: command not found\n`);
      return 127;
    }
    const why = this.blocked.get(c.name);
    if (why) {
      ctx.err(`${name}: ${why}\n`);
      return 1;
    }
    if (ctx.args.includes('--help')) {
      ctx.out(c.usage.endsWith('\n') ? c.usage : c.usage + '\n');
      return 0;
    }
    try {
      return await c.run(ctx);
    } catch (e) {
      ctx.err(`${name}: внутренняя ошибка эмулятора: ${(e as Error).message}\n`);
      return 1;
    }
  }
}

function escapeRe(c: string) {
  return c.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
}

/** Регулярное выражение для одного сегмента маски или `null`, если масочных символов нет. */
export function segRegex(seg: string, q: boolean[]): RegExp | null {
  let re = '';
  let glob = false;
  for (let i = 0; i < seg.length; i++) {
    const c = seg[i];
    if (q[i]) {
      re += escapeRe(c);
    } else if (c === '*') {
      re += '.*';
      glob = true;
    } else if (c === '?') {
      re += '.';
      glob = true;
    } else if (c === '[') {
      const end = seg.indexOf(']', i + 2);
      if (end < 0) {
        re += '\\[';
        continue;
      }
      let body = seg.slice(i + 1, end);
      const neg = body[0] === '!' || body[0] === '^';
      if (neg) body = body.slice(1);
      re += '[' + (neg ? '^' : '') + body.replace(/[\\\]]/g, '\\$&') + ']';
      i = end;
      glob = true;
    } else re += escapeRe(c);
  }
  return glob ? new RegExp('^' + re + '$') : null;
}
