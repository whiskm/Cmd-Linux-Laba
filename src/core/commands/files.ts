import { canWrite, DIR_MODE, ERR_TEXT, isErr, type FNode } from '../fs';
import { missingOperand, parseOpts } from '../opts';
import { basename, isInside } from '../path';
import type { Command, Ctx } from '../shell';
import { parseMode } from '../util';

/** Путь для сообщений `-v`: как ввёл пользователь, если он ввёл абсолютный путь, иначе относительно текущего каталога. */
function shown(ctx: Ctx, operand: string, abs: string): string {
  if (operand.startsWith('/')) return abs;
  const cwd = ctx.sh.cwd;
  return isInside(abs, cwd) && abs !== cwd ? abs.slice(cwd === '/' ? 1 : cwd.length + 1) : abs;
}

export const mkdir: Command = {
  name: 'mkdir',
  group: 'core',
  summary: 'создать каталог',
  usage: `Usage: mkdir [OPTION]... DIRECTORY...
Create the DIRECTORY(ies), if they do not already exist.

  -m, --mode=MODE   set file mode (as in chmod), not a=rwx - umask
  -p, --parents     no error if existing, make parent directories as needed
  -v, --verbose     print a message for each created directory`,
  run(ctx) {
    const o = parseOpts('mkdir', ctx.args, { flags: 'pv', values: 'm', long: { parents: 'p', verbose: 'v', 'mode=': 'm' } });
    if (typeof o === 'string') return ctx.err(o + '\n'), 1;
    if (!o.operands.length) return ctx.err(missingOperand('mkdir')), 1;
    let mode = DIR_MODE;
    const m = o.values.get('m');
    if (m !== undefined) {
      const parsed = parseMode(m, 0o777, true);
      if (parsed === null) return ctx.err(`mkdir: invalid mode '${m}'\n`), 1;
      mode = parsed;
    }
    let code = 0;
    for (const op of o.operands) {
      const abs = ctx.resolve(op);
      if (o.flags.has('p')) {
        const { created, err } = ctx.fs.mkdirp(abs, mode);
        if (o.flags.has('v')) for (const c of created) ctx.out(`mkdir: created directory '${shown(ctx, op, c)}'\n`);
        if (err) {
          ctx.err(`mkdir: cannot create directory '${op}': ${ERR_TEXT[err]}\n`);
          code = 1;
        }
      } else {
        const err = ctx.fs.mkdir(abs, mode);
        if (err) {
          ctx.err(`mkdir: cannot create directory '${op}': ${ERR_TEXT[err]}\n`);
          code = 1;
        } else if (o.flags.has('v')) ctx.out(`mkdir: created directory '${op}'\n`);
      }
    }
    return code;
  },
};

export const touch: Command = {
  name: 'touch',
  group: 'core',
  summary: 'создать пустой файл или обновить время изменения',
  usage: `Usage: touch [OPTION]... FILE...
Update the access and modification times of each FILE to the current time.
A FILE argument that does not exist is created empty.

  -c, --no-create   do not create any files`,
  run(ctx) {
    const o = parseOpts('touch', ctx.args, { flags: 'acm', long: { 'no-create': 'c' } });
    if (typeof o === 'string') return ctx.err(o + '\n'), 1;
    if (!o.operands.length) return ctx.err(missingOperand('touch', 'file operand')), 1;
    let code = 0;
    for (const op of o.operands) {
      const abs = ctx.resolve(op);
      if (o.flags.has('c') && !ctx.fs.exists(abs)) continue;
      const err = ctx.fs.touch(abs);
      if (err) {
        ctx.err(`touch: cannot touch '${op}': ${ERR_TEXT[err]}\n`);
        code = 1;
      }
    }
    return code;
  },
};

export const echo: Command = {
  name: 'echo',
  group: 'core',
  summary: 'вывести текст (с > или >> записать его в файл)',
  usage: `Usage: echo [-neE] [STRING]...
Echo the STRING(s) to standard output.

  -n     do not output the trailing newline
  -e     enable interpretation of backslash escapes
  -E     disable interpretation of backslash escapes (default)`,
  run(ctx) {
    let args = ctx.args;
    let newline = true;
    let escapes = false;
    while (args.length && /^-[neE]+$/.test(args[0])) {
      for (const c of args[0].slice(1)) {
        if (c === 'n') newline = false;
        if (c === 'e') escapes = true;
        if (c === 'E') escapes = false;
      }
      args = args.slice(1);
    }
    let text = args.join(' ');
    if (escapes) {
      const cut = text.indexOf('\\c');
      if (cut >= 0) {
        text = text.slice(0, cut);
        newline = false;
      }
      text = text.replace(/\\([ntr\\ab0])/g, (_, c: string) => ({ n: '\n', t: '\t', r: '\r', '\\': '\\', a: '', b: '\b', '0': '' })[c] ?? c);
    }
    ctx.out(text + (newline ? '\n' : ''));
    return 0;
  },
};

export const cat: Command = {
  name: 'cat',
  group: 'core',
  summary: 'вывести файл; cat > файл создаёт файл с текстом',
  usage: `Usage: cat [OPTION]... [FILE]...
Concatenate FILE(s) to standard output.
With no FILE, or when FILE is -, read standard input (finish with Ctrl-D).

  -E, --show-ends    display $ at end of each line
  -n, --number       number all output lines`,
  async run(ctx) {
    const o = parseOpts('cat', ctx.args, { flags: 'nEAbsTv', long: { number: 'n', 'show-ends': 'E' } });
    if (typeof o === 'string') return ctx.err(o + '\n'), 1;
    let n = 0;
    const fmt = (line: string) => {
      let s = line + (o.flags.has('E') ? '$' : '');
      if (o.flags.has('n')) s = `${String(++n).padStart(6)}\t${s}`;
      return s;
    };
    const emit = (text: string) => {
      if (!o.flags.has('n') && !o.flags.has('E')) return ctx.out(text);
      const parts = text.split('\n');
      const tail = parts.pop()!;
      for (const p of parts) ctx.out(fmt(p) + '\n');
      if (tail) ctx.out(fmt(tail));
    };
    const files = o.operands.length ? o.operands : ['-'];
    let code = 0;
    for (const f of files) {
      if (f === '-') {
        if (ctx.stdin !== null) emit(ctx.stdin);
        else {
          const r = await ctx.sh.io.readStdin((line) => emit(line + '\n'));
          if (r === 'int') return 130;
        }
        continue;
      }
      const data = ctx.fs.readFile(ctx.resolve(f));
      if (isErr(data)) {
        ctx.err(`cat: ${f}: ${ERR_TEXT[data]}\n`);
        code = 1;
      } else emit(data);
    }
    return code;
  },
};

export const rmdir: Command = {
  name: 'rmdir',
  group: 'core',
  summary: 'удалить пустой каталог',
  usage: `Usage: rmdir [OPTION]... DIRECTORY...
Remove the DIRECTORY(ies), if they are empty.

  -p, --parents   remove DIRECTORY and its ancestors;
                  e.g., 'rmdir -p a/b' is similar to 'rmdir a/b a'
  -v, --verbose   output a diagnostic for every directory processed`,
  run(ctx) {
    const o = parseOpts('rmdir', ctx.args, { flags: 'pv', long: { parents: 'p', verbose: 'v' } });
    if (typeof o === 'string') return ctx.err(o + '\n'), 1;
    if (!o.operands.length) return ctx.err(missingOperand('rmdir')), 1;
    let code = 0;
    const one = (op: string): boolean => {
      if (o.flags.has('v')) ctx.out(`rmdir: removing directory, '${op}'\n`);
      const err = ctx.fs.rmdir(ctx.resolve(op));
      if (err) {
        ctx.err(`rmdir: failed to remove '${op}': ${ERR_TEXT[err]}\n`);
        code = 1;
        return false;
      }
      return true;
    };
    for (const op of o.operands) {
      if (!one(op) || !o.flags.has('p')) continue;
      let p = op.replace(/\/+$/, '');
      while (p.includes('/')) {
        p = p.slice(0, p.lastIndexOf('/')).replace(/\/+$/, '');
        if (!p || !one(p)) break;
      }
    }
    return code;
  },
};

function fileKind(n: FNode) {
  return n.t === 'd' ? 'directory' : n.data ? 'regular file' : 'regular empty file';
}

export const rm: Command = {
  name: 'rm',
  group: 'core',
  summary: 'удалить файлы; rm -r удаляет каталоги',
  usage: `Usage: rm [OPTION]... [FILE]...
Remove (unlink) the FILE(s).

  -f, --force           ignore nonexistent files and arguments, never prompt
  -i                    prompt before every removal
  -r, -R, --recursive   remove directories and their contents recursively
  -d, --dir             remove empty directories
  -v, --verbose         explain what is being done`,
  async run(ctx) {
    const o = parseOpts('rm', ctx.args, {
      flags: 'firRdv',
      long: { force: 'f', interactive: 'i', recursive: 'r', dir: 'd', verbose: 'v', 'no-preserve-root': 'N' },
    });
    if (typeof o === 'string') return ctx.err(o + '\n'), 1;
    const force = o.flags.has('f');
    const inter = o.flags.has('i') && !force;
    const rec = o.flags.has('r') || o.flags.has('R');
    const verbose = o.flags.has('v');
    if (!o.operands.length) {
      if (force) return 0;
      return ctx.err(missingOperand('rm')), 1;
    }
    const ask = async (q: string) => /^y(es)?$/i.test(((await ctx.sh.io.readLine(`rm: ${q}? `)) ?? '').trim());
    let code = 0;

    const removeFile = async (abs: string, shownName: string, n: FNode) => {
      if (!force && !canWrite(n)) {
        if (!(await ask(`remove write-protected ${fileKind(n)} '${shownName}'`))) return;
      } else if (inter && !(await ask(`remove ${fileKind(n)} '${shownName}'`))) return;
      const err = ctx.fs.detach(abs);
      if (err) {
        ctx.err(`rm: cannot remove '${shownName}': ${ERR_TEXT[err]}\n`);
        code = 1;
      } else if (verbose) ctx.out(`removed '${shownName}'\n`);
    };

    const removeTree = async (abs: string, shownName: string, n: FNode): Promise<void> => {
      if (inter && Object.keys(n.kids!).length && !(await ask(`descend into directory '${shownName}'`))) return;
      if (!force && !canWrite(n) && Object.keys(n.kids!).length) {
        if (!(await ask(`descend into write-protected directory '${shownName}'`))) return;
      }
      for (const name of Object.keys(n.kids!).sort()) {
        const child = n.kids![name];
        const cAbs = abs === '/' ? '/' + name : abs + '/' + name;
        const cShown = shownName.replace(/\/+$/, '') + '/' + name;
        if (child.t === 'd') await removeTree(cAbs, cShown, child);
        else await removeFile(cAbs, cShown, child);
      }
      if (inter && !(await ask(`remove directory '${shownName}'`))) return;
      // Часть содержимого осталась (отказ в подтверждении или нет прав): каталог не трогаем.
      if (Object.keys(n.kids!).length) return;
      const err = ctx.fs.detach(abs);
      if (err) {
        ctx.err(`rm: cannot remove '${shownName}': ${ERR_TEXT[err]}\n`);
        code = 1;
      } else if (verbose) ctx.out(`removed directory '${shownName}'\n`);
    };

    for (const op of o.operands) {
      const base = op.replace(/\/+$/, '').split('/').pop();
      if (base === '.' || base === '..') {
        ctx.err(`rm: refusing to remove '.' or '..' directory: skipping '${op}'\n`);
        code = 1;
        continue;
      }
      const abs = ctx.resolve(op);
      if (abs === '/' && rec && !o.flags.has('N')) {
        ctx.err(`rm: it is dangerous to operate recursively on '/'\nrm: use --no-preserve-root to override this failsafe\n`);
        code = 1;
        continue;
      }
      const n = ctx.fs.lookup(abs);
      if (isErr(n)) {
        if (!force) {
          ctx.err(`rm: cannot remove '${op}': ${ERR_TEXT[n]}\n`);
          code = 1;
        }
        continue;
      }
      if (n.t === 'd') {
        if (rec) await removeTree(abs, op, n);
        else if (o.flags.has('d') && !Object.keys(n.kids!).length) {
          const err = ctx.fs.rmdir(abs);
          if (err) {
            ctx.err(`rm: cannot remove '${op}': ${ERR_TEXT[err]}\n`);
            code = 1;
          } else if (verbose) ctx.out(`removed directory '${op}'\n`);
        } else {
          ctx.err(`rm: cannot remove '${op}': ${o.flags.has('d') ? ERR_TEXT.ENOTEMPTY : ERR_TEXT.EISDIR}\n`);
          code = 1;
        }
      } else await removeFile(abs, op, n);
    }
    return code;
  },
};

const GARBAGE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*()_+-=[]{};:,.<>?/|~';

export const shred: Command = {
  name: 'shred',
  group: 'core',
  summary: 'перезаписать файл случайными данными (-u: и удалить)',
  usage: `Usage: shred [OPTION]... FILE...
Overwrite the specified FILE(s) repeatedly, in order to make it harder
for even very expensive hardware probing to recover the data.

  -f, --force            change permissions to allow writing if necessary
  -n, --iterations=N     overwrite N times instead of the default (3)
  -u, --remove           deallocate and remove file after overwriting
  -v, --verbose          show progress
  -z, --zero             add a final overwrite with zeros to hide shredding`,
  run(ctx) {
    const o = parseOpts('shred', ctx.args, {
      flags: 'fuvzx',
      values: 'ns',
      long: { force: 'f', remove: 'u', verbose: 'v', zero: 'z', 'iterations=': 'n' },
    });
    if (typeof o === 'string') return ctx.err(o + '\n'), 1;
    if (!o.operands.length) return ctx.err(missingOperand('shred', 'file operand')), 1;
    const nStr = o.values.get('n') ?? '3';
    if (!/^\d+$/.test(nStr)) return ctx.err(`shred: ${nStr}: invalid number of passes\n`), 1;
    const passes = parseInt(nStr, 10);
    const total = passes + (o.flags.has('z') ? 1 : 0);
    let code = 0;
    for (const op of o.operands) {
      const abs = ctx.resolve(op);
      const n = ctx.fs.lookup(abs);
      if (isErr(n) || n.t === 'd' || (!canWrite(n) && !o.flags.has('f'))) {
        const e = isErr(n) ? n : n.t === 'd' ? 'EISDIR' : 'EACCES';
        ctx.err(`shred: ${op}: failed to open for writing: ${ERR_TEXT[e]}\n`);
        code = 1;
        continue;
      }
      const len = new TextEncoder().encode(n.data ?? '').length;
      let data = '';
      for (let i = 0; i < len; i++) data += GARBAGE[Math.floor(Math.random() * GARBAGE.length)];
      if (o.flags.has('v')) {
        for (let p = 1; p <= passes; p++) ctx.out(`shred: ${op}: pass ${p}/${total} (random)...\n`);
        if (o.flags.has('z')) ctx.out(`shred: ${op}: pass ${total}/${total} (000000)...\n`);
      }
      n.data = o.flags.has('z') ? '\0'.repeat(len) : data;
      n.mtime = ctx.fs.now();
      ctx.fs.touched();
      if (o.flags.has('u')) {
        const prefix = op.includes('/') ? op.slice(0, op.lastIndexOf('/') + 1) : '';
        if (o.flags.has('v')) ctx.out(`shred: ${op}: removing\nshred: ${op}: renamed to ${prefix}${'0'.repeat(basename(abs).length)}\n`);
        const err = ctx.fs.detach(abs);
        if (err) {
          ctx.err(`shred: ${op}: failed to remove: ${ERR_TEXT[err]}\n`);
          code = 1;
        } else if (o.flags.has('v')) ctx.out(`shred: ${op}: removed\n`);
      }
    }
    return code;
  },
};
