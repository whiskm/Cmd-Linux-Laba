import { byteSize, ERR_TEXT, isErr, type FNode } from '../fs';
import { missingOperand, parseOpts } from '../opts';
import { join } from '../path';
import { segRegex, type Command, type Ctx } from '../shell';
import { lines, octal, parseMode } from '../util';
import { modeString } from '../fs';

/** Читает операнды-файлы или стандартный ввод. Возвращает пары [имя, текст]. */
async function inputs(ctx: Ctx, cmd: string, files: string[], openMsg: (f: string, e: string) => string): Promise<{ list: [string | null, string][]; code: number }> {
  const list: [string | null, string][] = [];
  let code = 0;
  if (!files.length) {
    if (ctx.stdin !== null) list.push([null, ctx.stdin]);
    else {
      let buf = '';
      await ctx.sh.io.readStdin((l) => (buf += l + '\n'));
      list.push([null, buf]);
    }
    return { list, code };
  }
  for (const f of files) {
    const d = ctx.fs.readFile(ctx.resolve(f));
    if (isErr(d)) {
      ctx.err(`${cmd}: ${openMsg(f, ERR_TEXT[d])}\n`);
      code = cmd === 'grep' ? 2 : 1;
    } else list.push([f, d]);
  }
  return { list, code };
}

export const chmod: Command = {
  name: 'chmod',
  group: 'extra',
  summary: 'изменить права доступа (755, u+x)',
  usage: `Usage: chmod [OPTION]... MODE[,MODE]... FILE...
  or:  chmod [OPTION]... OCTAL-MODE FILE...
Change the mode of each FILE to MODE.

  -R, --recursive   change files and directories recursively
  -v, --verbose     output a diagnostic for every file processed
MODE examples: 755, 644, u+x, go-w, a=r`,
  run(ctx) {
    // Запись вида `-w` или `-x` здесь означает права, а не опцию.
    const args = [...ctx.args];
    const modeIdx = args.findIndex((a) => /^[ugoa]*[-+=][rwxXt]*([,][ugoa]*[-+=][rwxXt]*)*$/.test(a) && a.startsWith('-'));
    let forcedMode: string | null = null;
    if (modeIdx >= 0) forcedMode = args.splice(modeIdx, 1)[0];
    const o = parseOpts('chmod', args, { flags: 'Rvcf', long: { recursive: 'R', verbose: 'v', changes: 'c', silent: 'f' } });
    if (typeof o === 'string') return ctx.err(o + '\n'), 1;
    const ops = forcedMode ? [forcedMode, ...o.operands] : o.operands;
    if (!ops.length) return ctx.err(missingOperand('chmod')), 1;
    if (ops.length === 1) return ctx.err(`chmod: missing operand after '${ops[0]}'\nTry 'chmod --help' for more information.\n`), 1;
    const spec = ops[0];
    if (parseMode(spec, 0o644, false) === null) return ctx.err(`chmod: invalid mode: '${spec}'\nTry 'chmod --help' for more information.\n`), 1;
    let code = 0;
    const apply = (abs: string, shown: string, n: FNode) => {
      const next = parseMode(spec, n.mode, n.t === 'd')!;
      const prev = n.mode;
      const err = ctx.fs.chmod(abs, next);
      if (err) {
        ctx.err(`chmod: changing permissions of '${shown}': Operation not permitted\n`);
        code = 1;
        return;
      }
      if (o.flags.has('v') || (o.flags.has('c') && prev !== next)) {
        const t = { ...n, mode: prev };
        ctx.out(
          prev === next
            ? `mode of '${shown}' retained as ${octal(prev)} (${modeString(t).slice(1)})\n`
            : `mode of '${shown}' changed from ${octal(prev)} (${modeString(t).slice(1)}) to ${octal(next)} (${modeString(n).slice(1)})\n`,
        );
      }
      if (o.flags.has('R') && n.t === 'd') for (const k of Object.keys(n.kids!).sort()) apply(join(abs, k), shown.replace(/\/+$/, '') + '/' + k, n.kids![k]);
    };
    for (const f of ops.slice(1)) {
      const abs = ctx.resolve(f);
      const n = ctx.fs.lookup(abs);
      if (isErr(n)) {
        ctx.err(`chmod: cannot access '${f}': ${ERR_TEXT[n]}\n`);
        code = 1;
        continue;
      }
      apply(abs, f, n);
    }
    return code;
  },
};

/** Базовые регулярные выражения grep в синтаксис JavaScript. */
function breToJs(p: string): string {
  let out = '';
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === '\\' && i + 1 < p.length) {
      const n = p[++i];
      out += '+?|(){}'.includes(n) ? n : '\\' + n;
    } else if ('+?|(){}'.includes(c)) out += '\\' + c;
    else out += c;
  }
  return out;
}

export const grep: Command = {
  name: 'grep',
  group: 'extra',
  summary: 'найти строки по шаблону',
  usage: `Usage: grep [OPTION]... PATTERNS [FILE]...
Search for PATTERNS in each FILE.

  -i, --ignore-case         ignore case distinctions
  -v, --invert-match        select non-matching lines
  -w, --word-regexp         match only whole words
  -n, --line-number         print line number with output lines
  -c, --count               print only a count of selected lines per FILE
  -l, --files-with-matches  print only names of FILEs with selected lines
  -r, --recursive           search directories recursively
  -E, --extended-regexp     PATTERNS are extended regular expressions
  -F, --fixed-strings       PATTERNS are strings`,
  async run(ctx) {
    const o = parseOpts('grep', ctx.args, {
      flags: 'ivwnclrRHhoEFsq',
      values: 'e',
      long: {
        'ignore-case': 'i',
        'invert-match': 'v',
        'word-regexp': 'w',
        'line-number': 'n',
        count: 'c',
        'files-with-matches': 'l',
        recursive: 'r',
        'extended-regexp': 'E',
        'fixed-strings': 'F',
        'only-matching': 'o',
        quiet: 'q',
        'no-messages': 's',
      },
    });
    if (typeof o === 'string') return ctx.err(o.replace("Try 'grep --help'", "Usage: grep [OPTION]... PATTERNS [FILE]...\nTry 'grep --help'") + '\n'), 2;
    const f = o.flags;
    const ops = [...o.operands];
    const pat = o.values.get('e') ?? ops.shift();
    if (pat === undefined) return ctx.err("Usage: grep [OPTION]... PATTERNS [FILE]...\nTry 'grep --help' for more information.\n"), 2;
    let src = f.has('F') ? pat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : f.has('E') ? pat : breToJs(pat);
    if (f.has('w')) src = `(?<![\\p{L}\\p{N}_])(?:${src})(?![\\p{L}\\p{N}_])`;
    let re: RegExp;
    try {
      re = new RegExp(src, 'gu' + (f.has('i') ? 'i' : ''));
    } catch {
      return ctx.err('grep: Invalid regular expression\n'), 2;
    }
    const rec = f.has('r') || f.has('R');
    let files: string[] = ops;
    let code = 0;
    if (rec) {
      if (!files.length) files = ['.'];
      const expanded: string[] = [];
      for (const op of files) {
        const abs = ctx.resolve(op);
        const n = ctx.fs.get(abs);
        if (n?.t === 'd') {
          ctx.fs.walk(abs, (p, k) => {
            if (k.t === 'f') expanded.push((op === '.' ? '' : op.replace(/\/+$/, '') + '/') + p.slice(abs === '/' ? 1 : abs.length + 1));
          });
        } else expanded.push(op);
      }
      files = expanded;
    } else {
      files = files.filter((op) => {
        if (ctx.fs.isDir(ctx.resolve(op))) {
          if (!f.has('s')) ctx.err(`grep: ${op}: Is a directory\n`);
          return false;
        }
        return true;
      });
      if (!files.length && ops.length) return 2;
    }
    const { list, code: c } = await inputs(ctx, 'grep', files, (fl, e) => `${fl}: ${e}`);
    code = c;
    const multi = list.length > 1 || rec;
    const color = ctx.tty;
    const fname = (n: string) => (color ? `\x1b[35m${n}\x1b[0m\x1b[36m:\x1b[0m` : `${n}:`);
    let any = false;
    for (const [name, text] of list) {
      let count = 0;
      for (const [i, line] of lines(text).entries()) {
        re.lastIndex = 0;
        const hit = re.test(line);
        if (hit === f.has('v')) continue;
        count++;
        any = true;
        if (f.has('q') || f.has('l') || f.has('c')) continue;
        let shownLine = line;
        if (f.has('o') && !f.has('v')) {
          for (const m of line.matchAll(re)) ctx.out((multi && name ? fname(name) : '') + (f.has('n') ? `${i + 1}:` : '') + (color ? `\x1b[1;31m${m[0]}\x1b[0m` : m[0]) + '\n');
          continue;
        }
        if (color && !f.has('v')) shownLine = line.replace(re, (m) => `\x1b[1;31m${m}\x1b[0m`);
        const num = f.has('n') ? (color ? `\x1b[32m${i + 1}\x1b[0m\x1b[36m:\x1b[0m` : `${i + 1}:`) : '';
        ctx.out((multi && name && !f.has('h') ? fname(name) : '') + num + shownLine + '\n');
      }
      if (f.has('c') && !f.has('q')) ctx.out((multi && name ? fname(name) : '') + count + '\n');
      if (f.has('l') && count && !f.has('q')) ctx.out((color ? `\x1b[35m${name ?? '(standard input)'}\x1b[0m` : name ?? '(standard input)') + '\n');
    }
    if (code) return 2;
    return any ? 0 : 1;
  },
};

export const find: Command = {
  name: 'find',
  group: 'extra',
  summary: 'искать файлы по имени и типу',
  usage: `Usage: find [path...] [expression]
Expressions:
  -name PATTERN    file name matches shell PATTERN (use quotes: -name "*.txt")
  -iname PATTERN   like -name, but case insensitive
  -type f|d        file is a regular file (f) or directory (d)
  -maxdepth N      descend at most N levels
  -mindepth N      do not apply tests at levels less than N
  -empty           file or directory is empty
  -not, !          negate the next test
  -delete          delete found files`,
  run(ctx) {
    const args = ctx.args;
    let i = 0;
    const paths: string[] = [];
    while (i < args.length && !args[i].startsWith('-') && args[i] !== '!' && args[i] !== '(') paths.push(args[i++]);
    if (!paths.length) paths.push('.');
    type Test = (n: FNode, name: string) => boolean;
    const tests: Test[] = [];
    let maxDepth = Infinity;
    let minDepth = 0;
    let del = false;
    let negate = false;
    const add = (t: Test) => {
      const neg = negate;
      tests.push(neg ? (n, nm) => !t(n, nm) : t);
      negate = false;
    };
    for (; i < args.length; i++) {
      const a = args[i];
      const need = () => {
        const v = args[++i];
        if (v === undefined) throw new Error(`find: missing argument to \`${a}'`);
        return v;
      };
      try {
        if (a === '-name' || a === '-iname') {
          const v = need();
          const re = segRegex(v, Array(v.length).fill(false));
          const ci = a === '-iname';
          add((_n, nm) => (re ? new RegExp(re.source, ci ? 'i' : '').test(nm) : ci ? nm.toLowerCase() === v.toLowerCase() : nm === v));
        } else if (a === '-type') {
          const v = need();
          if (v !== 'f' && v !== 'd') return ctx.err(`find: Unknown argument to -type: ${v}\n`), 1;
          add((n) => n.t === v);
        } else if (a === '-maxdepth' || a === '-mindepth') {
          const v = parseInt(need(), 10);
          if (Number.isNaN(v)) return ctx.err(`find: Expected a positive decimal integer argument to ${a}\n`), 1;
          if (a === '-maxdepth') maxDepth = v;
          else minDepth = v;
        } else if (a === '-empty') add((n) => (n.t === 'd' ? !Object.keys(n.kids!).length : byteSize(n) === 0));
        else if (a === '-not' || a === '!') negate = true;
        else if (a === '-print') continue;
        else if (a === '-delete') del = true;
        else return ctx.err(`find: unknown predicate \`${a}'\n`), 1;
      } catch (e) {
        return ctx.err((e as Error).message + '\n'), 1;
      }
    }
    let code = 0;
    const found: { abs: string; shown: string; n: FNode }[] = [];
    for (const p of paths) {
      const abs = ctx.resolve(p);
      const root = ctx.fs.lookup(abs);
      if (isErr(root)) {
        ctx.err(`find: '${p}': ${ERR_TEXT[root]}\n`);
        code = 1;
        continue;
      }
      const visit = (n: FNode, a: string, shown: string, depth: number) => {
        const name = depth === 0 ? p.replace(/\/+$/, '').split('/').pop() || p : shown.split('/').pop()!;
        if (depth >= minDepth && tests.every((t) => t(n, name))) found.push({ abs: a, shown, n });
        if (n.t === 'd' && depth < maxDepth) for (const k of Object.keys(n.kids!).sort()) visit(n.kids![k], join(a, k), shown.replace(/\/+$/, '') + '/' + k, depth + 1);
      };
      visit(root, abs, p, 0);
    }
    if (del) {
      for (const it of found.reverse()) {
        const err = it.n.t === 'd' ? ctx.fs.rmdir(it.abs) : ctx.fs.unlink(it.abs);
        if (err) {
          ctx.err(`find: cannot delete '${it.shown}': ${ERR_TEXT[err]}\n`);
          code = 1;
        }
      }
    } else for (const it of found) ctx.out(it.shown + '\n');
    return code;
  },
};

function headTail(which: 'head' | 'tail'): Command {
  return {
    name: which,
    group: 'extra',
    summary: which === 'head' ? 'показать первые строки файла' : 'показать последние строки файла',
    usage: `Usage: ${which} [OPTION]... [FILE]...
Print the ${which === 'head' ? 'first' : 'last'} 10 lines of each FILE to standard output.

  -n, --lines=NUM   print the ${which === 'head' ? 'first' : 'last'} NUM lines instead of the ${which === 'head' ? 'first' : 'last'} 10${which === 'tail' ? '\n                    use -n +NUM to output starting with line NUM' : ''}
  -NUM              same as -n NUM`,
    async run(ctx) {
      const args = ctx.args.flatMap((a) => (/^-\d+$/.test(a) ? ['-n', a.slice(1)] : [a]));
      const o = parseOpts(which, args, { flags: 'qv', values: 'nc', long: { 'lines=': 'n', quiet: 'q', verbose: 'v' } });
      if (typeof o === 'string') return ctx.err(o + '\n'), 1;
      const nStr = o.values.get('n') ?? '10';
      if (!/^[+-]?\d+$/.test(nStr)) return ctx.err(`${which}: invalid number of lines: '${nStr}'\n`), 1;
      const fromStart = which === 'tail' && nStr.startsWith('+');
      const n = Math.abs(parseInt(nStr, 10));
      const files = o.operands;
      for (const fl of files) {
        if (ctx.fs.isDir(ctx.resolve(fl))) {
          ctx.err(`${which}: error reading '${fl}': Is a directory\n`);
          return 1;
        }
      }
      const { list, code } = await inputs(ctx, which, files, (fl, e) => `cannot open '${fl}' for reading: ${e}`);
      list.forEach(([name, text], idx) => {
        if ((list.length > 1 || o.flags.has('v')) && !o.flags.has('q')) ctx.out(`${idx ? '\n' : ''}==> ${name ?? 'standard input'} <==\n`);
        const ls = lines(text);
        const pick = which === 'head' ? ls.slice(0, n) : fromStart ? ls.slice(Math.max(n - 1, 0)) : n ? ls.slice(-n) : [];
        if (pick.length) ctx.out(pick.join('\n') + '\n');
      });
      return code;
    },
  };
}
export const head = headTail('head');
export const tail = headTail('tail');

export const wc: Command = {
  name: 'wc',
  group: 'extra',
  summary: 'посчитать строки, слова и байты',
  usage: `Usage: wc [OPTION]... [FILE]...
Print newline, word, and byte counts for each FILE.

  -c, --bytes    print the byte counts
  -m, --chars    print the character counts
  -l, --lines    print the newline counts
  -w, --words    print the word counts`,
  async run(ctx) {
    const o = parseOpts('wc', ctx.args, { flags: 'cmlw', long: { bytes: 'c', chars: 'm', lines: 'l', words: 'w' } });
    if (typeof o === 'string') return ctx.err(o + '\n'), 1;
    let want = ['l', 'w', 'm', 'c'].filter((k) => o.flags.has(k));
    if (!want.length) want = ['l', 'w', 'c'];
    for (const fl of o.operands) {
      if (ctx.fs.isDir(ctx.resolve(fl))) ctx.err(`wc: ${fl}: Is a directory\n`);
    }
    const files = o.operands.filter((fl) => !ctx.fs.isDir(ctx.resolve(fl)));
    const { list, code } = await inputs(ctx, 'wc', files, (fl, e) => `${fl}: ${e}`);
    const rows: [number[], string | null][] = list.map(([name, t]) => [
      want.map((k) => (k === 'l' ? (t.match(/\n/g) ?? []).length : k === 'w' ? t.split(/\s+/).filter(Boolean).length : k === 'm' ? [...t].length : new TextEncoder().encode(t).length)),
      name,
    ]);
    if (rows.length > 1) rows.push([want.map((_, i) => rows.reduce((a, r) => a + r[0][i], 0)), 'total']);
    const width = want.length === 1 && rows.length === 1 ? 0 : Math.max(...rows.flatMap((r) => r[0].map((v) => String(v).length)));
    for (const [vals, name] of rows) ctx.out(vals.map((v) => String(v).padStart(width)).join(' ') + (name ? ' ' + name : '') + '\n');
    return code || (o.operands.length !== files.length ? 1 : 0);
  },
};
