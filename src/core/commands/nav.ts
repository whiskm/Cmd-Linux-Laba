import { byteSize, canExec, canRead, ERR_TEXT, isErr, modeString, type FNode } from '../fs';
import { parseOpts } from '../opts';
import { join } from '../path';
import type { Command, Ctx, EditorRequest } from '../shell';
import { columns, humanSize, lsDate } from '../util';

const BLUE = '\x1b[1;34m';
const GREEN = '\x1b[1;32m';
const STICKY = '\x1b[30;42m';
const RESET = '\x1b[0m';

export function paintName(name: string, n: FNode, tty: boolean): string {
  if (!tty) return name;
  if (n.t === 'd') return (n.mode & 0o1002) === 0o1002 ? STICKY + name + RESET : BLUE + name + RESET;
  if (n.mode & 0o111) return GREEN + name + RESET;
  return name;
}

export const ls: Command = {
  name: 'ls',
  group: 'service',
  summary: 'показать содержимое каталога (-l подробно, -a со скрытыми)',
  usage: `Usage: ls [OPTION]... [FILE]...
List information about the FILEs (the current directory by default).

  -a, --all            do not ignore entries starting with .
  -A, --almost-all     do not list implied . and ..
  -d, --directory      list directories themselves, not their contents
  -F, --classify       append indicator (one of */) to entries
  -h, --human-readable with -l, print sizes like 1K 234M 2G
  -l                   use a long listing format
  -R, --recursive      list subdirectories recursively
  -1                   list one file per line`,
  run(ctx) {
    const o = parseOpts('ls', ctx.args, {
      flags: 'aAdFhlR1iSt',
      long: { all: 'a', 'almost-all': 'A', directory: 'd', classify: 'F', 'human-readable': 'h', recursive: 'R' },
    });
    if (typeof o === 'string') return ctx.err(o + '\n'), 2;
    const f = o.flags;
    const ops = o.operands.length ? o.operands : ['.'];
    const user = ctx.sh.user;
    let code = 0;

    const decorate = (name: string, n: FNode) => {
      let s = paintName(name, n, ctx.tty);
      if (f.has('F')) s += n.t === 'd' ? '/' : n.mode & 0o111 ? '*' : '';
      return s;
    };
    const plainLen = (name: string, n: FNode) => name.length + (f.has('F') && (n.t === 'd' || n.mode & 0o111) ? 1 : 0);

    const longLine = (name: string, n: FNode) => {
      const links = n.t === 'd' ? 2 + Object.values(n.kids!).filter((k) => k.t === 'd').length : 1;
      const owner = n.owner ?? user;
      const size = f.has('h') ? humanSize(byteSize(n)) : String(byteSize(n));
      return `${modeString(n)} ${links} ${owner.padEnd(user.length)} ${owner.padEnd(user.length)} ${size.padStart(5)} ${lsDate(n.mtime)} ${decorate(name, n)}`;
    };

    const print = (entries: [string, FNode][]) => {
      if (f.has('l')) {
        for (const [name, n] of entries) ctx.out(longLine(name, n) + '\n');
      } else if (f.has('1') || !ctx.tty) {
        for (const [name, n] of entries) ctx.out(decorate(name, n) + '\n');
      } else {
        ctx.out(columns(entries.map(([name, n]) => ({ text: decorate(name, n), len: plainLen(name, n) })), ctx.sh.io.cols()));
      }
    };

    const entriesOf = (abs: string, dir: FNode): [string, FNode][] => {
      const list: [string, FNode][] = [];
      if (f.has('a')) {
        list.push(['.', dir]);
        list.push(['..', ctx.fs.get(join(abs, '..'))!]);
      }
      for (const name of Object.keys(dir.kids!).sort()) {
        if (name.startsWith('.') && !f.has('a') && !f.has('A')) continue;
        list.push([name, dir.kids![name]]);
      }
      return list;
    };

    const files: [string, FNode][] = [];
    const dirs: [string, string, FNode][] = [];
    for (const op of ops) {
      const abs = ctx.resolve(op);
      const n = ctx.fs.lookup(abs);
      if (isErr(n)) {
        ctx.err(`ls: cannot access '${op}': ${ERR_TEXT[n]}\n`);
        code = 2;
        continue;
      }
      if (n.t === 'd' && !f.has('d')) dirs.push([op, abs, n]);
      else files.push([op, n]);
    }
    if (files.length) print(files);
    const header = ops.length > 1 || f.has('R');
    let first = !files.length;

    const listDir = (op: string, abs: string, n: FNode) => {
      if (!first) ctx.out('\n');
      first = false;
      if (header) ctx.out(`${op}:\n`);
      if (!canRead(n)) {
        ctx.err(`ls: cannot open directory '${op}': ${ERR_TEXT.EACCES}\n`);
        code = 2;
        return;
      }
      const entries = entriesOf(abs, n);
      if (f.has('l')) {
        const blocks = entries.reduce((a, [, k]) => a + (k.t === 'd' ? 4 : Math.ceil(byteSize(k) / 4096) * 4), 0);
        ctx.out(`total ${blocks}\n`);
      }
      print(entries);
      if (f.has('R')) {
        for (const [name, k] of entries) {
          if (k.t === 'd' && name !== '.' && name !== '..') listDir(op.replace(/\/+$/, '') + '/' + name, join(abs, name), k);
        }
      }
    };
    for (const [op, abs, n] of dirs) listDir(op, abs, n);
    return code;
  },
};

export const cd: Command = {
  name: 'cd',
  group: 'service',
  summary: 'перейти в каталог (cd .. на уровень выше, cd ~ домой)',
  usage: `cd: cd [dir]
    Change the shell working directory.
    'cd' without arguments goes to HOME, 'cd -' goes to the previous directory.`,
  run(ctx) {
    const sh = ctx.sh;
    const args = ctx.args.filter((a) => a !== '--');
    if (args.length > 1) return ctx.err('bash: cd: too many arguments\n'), 1;
    let target = args[0] ?? '~';
    if (target === '-') {
      if (!sh.oldpwd) return ctx.err('bash: cd: OLDPWD not set\n'), 1;
      target = sh.oldpwd;
      ctx.out(target + '\n');
    }
    const abs = ctx.resolve(target);
    const n = ctx.fs.lookup(abs);
    if (isErr(n)) return ctx.err(`bash: cd: ${target}: ${ERR_TEXT[n]}\n`), 1;
    if (n.t !== 'd') return ctx.err(`bash: cd: ${target}: ${ERR_TEXT.ENOTDIR}\n`), 1;
    if (!canExec(n)) return ctx.err(`bash: cd: ${target}: ${ERR_TEXT.EACCES}\n`), 1;
    sh.oldpwd = sh.cwd;
    sh.cwd = abs;
    return 0;
  },
};

export const pwd: Command = {
  name: 'pwd',
  group: 'service',
  summary: 'показать текущий каталог',
  usage: 'pwd: pwd\n    Print the name of the current working directory.',
  run(ctx) {
    ctx.out(ctx.sh.cwd + '\n');
    return 0;
  },
};

export const tree: Command = {
  name: 'tree',
  group: 'service',
  summary: 'показать дерево каталогов',
  usage: `usage: tree [-ad] [-L level] [directory ...]
  -a          All files are listed.
  -d          List directories only.
  -L level    Descend only level directories deep.`,
  run(ctx) {
    const o = parseOpts('tree', ctx.args, { flags: 'adfC', values: 'L' });
    if (typeof o === 'string') return ctx.err(o.replace(/Try.*/, '') + '\n'), 1;
    const maxDepth = o.values.has('L') ? parseInt(o.values.get('L')!, 10) : Infinity;
    if (Number.isNaN(maxDepth) || maxDepth < 1) return ctx.err('tree: Invalid level, must be greater than 0.\n'), 1;
    let dirs = 0;
    let files = 0;
    const walk = (n: FNode, prefix: string, depth: number) => {
      if (depth >= maxDepth) return;
      const names = Object.keys(n.kids!)
        .sort()
        .filter((k) => (o.flags.has('a') || !k.startsWith('.')) && (!o.flags.has('d') || n.kids![k].t === 'd'));
      names.forEach((name, i) => {
        const k = n.kids![name];
        const last = i === names.length - 1;
        ctx.out(prefix + (last ? '└── ' : '├── ') + paintName(name, k, ctx.tty) + '\n');
        if (k.t === 'd') {
          dirs++;
          walk(k, prefix + (last ? '    ' : '│   '), depth + 1);
        } else files++;
      });
    };
    for (const op of o.operands.length ? o.operands : ['.']) {
      const n = ctx.fs.lookup(ctx.resolve(op));
      if (isErr(n) || n.t !== 'd') {
        ctx.out(`${op}  [error opening dir]\n`);
        continue;
      }
      ctx.out(paintName(op, n, ctx.tty) + '\n');
      walk(n, '', 0);
    }
    const plural = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
    ctx.out(`\n${plural(dirs, 'directory', 'directories')}${o.flags.has('d') ? '' : ', ' + plural(files, 'file', 'files')}\n`);
    return 0;
  },
};

function editor(kind: 'nano' | 'vim', name: string, summary: string, usage: string): Command {
  return {
    name,
    group: 'core',
    summary,
    usage,
    async run(ctx: Ctx) {
      const ops = ctx.args.filter((a) => !a.startsWith('-') && !a.startsWith('+'));
      const op = ops[0] ?? null;
      const abs = op ? ctx.resolve(op) : null;
      const node = abs ? ctx.fs.get(abs) : null;
      if (node?.t === 'd') return ctx.err(`${name}: ${op}: ${ERR_TEXT.EISDIR}\n`), 1;
      if (node && !canRead(node)) return ctx.err(`${name}: ${op}: ${ERR_TEXT.EACCES}\n`), 1;
      const req: EditorRequest = {
        kind,
        path: abs,
        display: op ?? '',
        content: node?.data ?? '',
        isNew: !node,
        save(content, newPath) {
          const target = newPath ? ctx.resolve(newPath) : abs;
          if (!target) return 'No file name';
          // nano и vim по умолчанию дописывают перевод строки в конец файла.
          const data = content && !content.endsWith('\n') ? content + '\n' : content;
          const err = ctx.fs.writeFile(target, data);
          return err ? ERR_TEXT[err] : null;
        },
      };
      await ctx.sh.io.openEditor(req);
      return 0;
    },
  };
}

export const nano = editor(
  'nano',
  'nano',
  'простой текстовый редактор (Ctrl+O сохранить, Ctrl+X выйти)',
  `Usage: nano [OPTIONS] [FILE]
  Ctrl+O   write the file
  Ctrl+X   exit (asks to save changes)`,
);

const vimUsage = `Usage: vim [file]
  i        insert mode,  Esc  normal mode
  :w       write,  :q  quit,  :wq or :x  write and quit,  :q!  quit without saving`;
export const vim = editor('vim', 'vim', 'текстовый редактор с режимами (i, Esc, :wq)', vimUsage);
export const vi = { ...editor('vim', 'vi', 'то же, что vim', vimUsage) };
