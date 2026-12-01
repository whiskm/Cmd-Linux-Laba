import { canRead, canWrite, ERR_TEXT, isErr, UMASK, VFS, type Err, type FNode } from '../fs';
import { missingOperand, parseOpts } from '../opts';
import { basename, dirname, isInside, join } from '../path';
import type { Command, Ctx } from '../shell';

interface CopyOpts {
  /** Сохранять права. */
  perms: boolean;
  /** Сохранять время изменения. */
  times: boolean;
  /** Пропускать файлы с тем же содержимым и временем (поведение rsync). */
  skipSame?: boolean;
  /** Вызывается для каждого скопированного пути. */
  report?: (src: string, dst: string, n: FNode) => void;
}

/**
 * Рекурсивно копирует узел `src` (по пути `srcAbs`) в `dstAbs`, сливая каталоги.
 * Возвращает первую ошибку и путь, на котором она случилась.
 */
export function copyInto(fs: VFS, srcAbs: string, src: FNode, dstAbs: string, o: CopyOpts): { err: Err; at: string } | null {
  const now = fs.now();
  const ex = fs.get(dstAbs);
  if (src.t === 'f') {
    if (!canRead(src)) return { err: 'EACCES', at: srcAbs };
    if (ex && ex.t === 'd') return { err: 'EISDIR', at: dstAbs };
    if (ex) {
      if (o.skipSame && ex.data === src.data && (!o.times || ex.mtime === src.mtime)) return null;
      if (!canWrite(ex)) return { err: 'EACCES', at: dstAbs };
      ex.data = src.data;
      ex.mtime = o.times ? src.mtime : now;
      if (o.perms) ex.mode = src.mode;
      fs.touched();
    } else {
      const n: FNode = { t: 'f', data: src.data ?? '', mode: o.perms ? src.mode : src.mode & ~UMASK, mtime: o.times ? src.mtime : now };
      const err = fs.put(dstAbs, n);
      if (err) return { err, at: dstAbs };
    }
    o.report?.(srcAbs, dstAbs, src);
    return null;
  }
  if (ex && ex.t !== 'd') return { err: 'ENOTDIR', at: dstAbs };
  if (!ex) {
    const err = fs.put(dstAbs, { t: 'd', mode: (o.perms ? src.mode : src.mode & ~UMASK) | 0o700, mtime: now, kids: {} });
    if (err) return { err, at: dstAbs };
  }
  o.report?.(srcAbs, dstAbs, src);
  for (const name of Object.keys(src.kids!).sort()) {
    const r = copyInto(fs, join(srcAbs, name), src.kids![name], join(dstAbs, name), o);
    if (r) return r;
  }
  const d = fs.get(dstAbs)!;
  if (o.perms) d.mode = src.mode;
  if (o.times) d.mtime = src.mtime;
  return null;
}

export const cp: Command = {
  name: 'cp',
  group: 'core',
  summary: 'копировать файлы; cp -r копирует каталоги',
  usage: `Usage: cp [OPTION]... SOURCE DEST
  or:  cp [OPTION]... SOURCE... DIRECTORY
Copy SOURCE to DEST, or multiple SOURCE(s) to DIRECTORY.

  -a, --archive        same as -dR --preserve=all
  -n, --no-clobber     do not overwrite an existing file
  -p                   preserve mode, ownership, timestamps
  -r, -R, --recursive  copy directories recursively
  -v, --verbose        explain what is being done`,
  run(ctx) {
    const o = parseOpts('cp', ctx.args, {
      flags: 'aprRvnfid',
      long: { archive: 'a', recursive: 'r', verbose: 'v', 'no-clobber': 'n', force: 'f', interactive: 'i', preserve: 'p' },
    });
    if (typeof o === 'string') return ctx.err(o + '\n'), 1;
    const ops = o.operands;
    if (!ops.length) return ctx.err(missingOperand('cp', 'file operand')), 1;
    if (ops.length === 1) return ctx.err(`cp: missing destination file operand after '${ops[0]}'\nTry 'cp --help' for more information.\n`), 1;
    const rec = o.flags.has('r') || o.flags.has('R') || o.flags.has('a');
    const keep = o.flags.has('p') || o.flags.has('a');
    const destOp = ops[ops.length - 1];
    const destAbs = ctx.resolve(destOp);
    const destNode = ctx.fs.get(destAbs);
    const sources = ops.slice(0, -1);
    const intoDir = destNode?.t === 'd';
    if (sources.length > 1 && !intoDir) {
      ctx.err(destNode ? `cp: target '${destOp}' is not a directory\n` : `cp: target '${destOp}': No such file or directory\n`);
      return 1;
    }
    let code = 0;
    for (const s of sources) {
      const sAbs = ctx.resolve(s);
      const n = ctx.fs.lookup(sAbs);
      if (isErr(n)) {
        ctx.err(`cp: cannot stat '${s}': ${ERR_TEXT[n]}\n`);
        code = 1;
        continue;
      }
      if (n.t === 'd' && !rec) {
        ctx.err(`cp: -r not specified; omitting directory '${s}'\n`);
        code = 1;
        continue;
      }
      const target = intoDir ? join(destAbs, basename(sAbs)) : destAbs;
      const tShown = intoDir ? destOp.replace(/\/+$/, '') + '/' + basename(sAbs) : destOp;
      if (target === sAbs) {
        ctx.err(`cp: '${s}' and '${tShown}' are the same file\n`);
        code = 1;
        continue;
      }
      if (n.t === 'd' && isInside(target, sAbs)) {
        ctx.err(`cp: cannot copy a directory, '${s}', into itself, '${tShown}'\n`);
        code = 1;
        continue;
      }
      const ex = ctx.fs.get(target);
      if (ex && ex.t === 'd' && n.t === 'f') {
        ctx.err(`cp: cannot overwrite directory '${tShown}' with non-directory\n`);
        code = 1;
        continue;
      }
      if (ex && ex.t === 'f' && n.t === 'd') {
        ctx.err(`cp: cannot overwrite non-directory '${tShown}' with directory '${s}'\n`);
        code = 1;
        continue;
      }
      if (ex && n.t === 'f' && o.flags.has('n')) continue;
      const r = copyInto(ctx.fs, sAbs, n, target, {
        perms: keep,
        times: keep,
        report: (src, dst) => {
          if (o.flags.has('v')) ctx.out(`'${src === sAbs ? s : s.replace(/\/+$/, '') + src.slice(sAbs.length)}' -> '${dst === target ? tShown : tShown + dst.slice(target.length)}'\n`);
        },
      });
      if (r) {
        const what = r.err === 'EACCES' && r.at.startsWith(sAbs) && r.at !== target ? `cannot open '${s}' for reading` : n.t === 'f' ? `cannot create regular file '${tShown}'` : `cannot create directory '${tShown}'`;
        ctx.err(`cp: ${what}: ${ERR_TEXT[r.err]}\n`);
        code = 1;
      }
    }
    return code;
  },
};

const fmtNum = (n: number) => n.toLocaleString('en-US');

export const rsync: Command = {
  name: 'rsync',
  group: 'core',
  summary: 'синхронизировать и копировать файлы и каталоги',
  usage: `Usage: rsync [OPTION]... SRC [SRC]... DEST

  -v, --verbose       increase verbosity
  -r, --recursive     recurse into directories
  -a, --archive       archive mode is -rlptgoD (no -A,-X,-U,-N,-H)
  -p, --perms         preserve permissions
  -t, --times         preserve modification times
  -z, --compress      compress file data during the transfer
  -h, --human-readable output numbers in a human-readable format
      --progress      show progress during transfer

Note: a trailing slash on SRC copies the contents of the directory,
without it the directory itself is copied into DEST.`,
  run(ctx) {
    const o = parseOpts('rsync', ctx.args, {
      flags: 'vrapztPhlgoDn',
      long: { verbose: 'v', recursive: 'r', archive: 'a', perms: 'p', times: 't', compress: 'z', progress: 'P', 'human-readable': 'h', 'dry-run': 'n' },
    });
    if (typeof o === 'string') return ctx.err(o.replace(/Try 'rsync --help'.*/, 'rsync error: syntax or usage error (code 1) at main.c(1795) [client=3.2.7]') + '\n'), 1;
    const ops = o.operands;
    if (ops.length < 2) {
      ctx.err(`Usage: rsync [OPTION]... SRC [SRC]... DEST\nrsync error: syntax or usage error (code 1) at main.c(1795) [client=3.2.7]\n`);
      return 1;
    }
    const remote = ops.find((x) => /^[^/]*:/.test(x) || x.startsWith('rsync://'));
    if (remote) {
      const host = remote.replace(/^rsync:\/\//, '').split(':')[0].replace(/^.*@/, '');
      ctx.err(
        `ssh: Could not resolve hostname ${host}: Name or service not known\nrsync: connection unexpectedly closed (0 bytes received so far) [sender]\nrsync error: unexplained error (code 255) at io.c(232) [sender=3.2.7]\n(эмулятор: удалённые хосты недоступны, копируйте локально)\n`,
      );
      return 255;
    }
    const arch = o.flags.has('a');
    const rec = arch || o.flags.has('r');
    const perms = arch || o.flags.has('p');
    const times = arch || o.flags.has('t');
    const verbose = o.flags.has('v');
    const destOp = ops[ops.length - 1];
    const destAbs = ctx.resolve(destOp);
    const listed: string[] = [];
    let total = 0;
    let errors = false;

    if (verbose) ctx.out('sending incremental file list\n');
    for (const s of ops.slice(0, -1)) {
      const sAbs = ctx.resolve(s);
      const n = ctx.fs.lookup(sAbs);
      if (isErr(n)) {
        ctx.err(`rsync: [sender] link_stat "${sAbs}" failed: ${ERR_TEXT[n]} (2)\n`);
        errors = true;
        continue;
      }
      if (n.t === 'd' && !rec) {
        ctx.out(`skipping directory ${s.replace(/\/+$/, '') || s}\n`);
        continue;
      }
      let dest = ctx.fs.get(destAbs);
      const needDir = n.t === 'd' || destOp.endsWith('/') || ops.length > 2;
      if (!dest && needDir) {
        const err = ctx.fs.mkdir(destAbs);
        if (err) {
          ctx.err(`rsync: [Receiver] mkdir "${destAbs}" failed: ${ERR_TEXT[err]} (2)\nrsync error: error in file IO (code 11) at main.c(785) [Receiver=3.2.7]\n`);
          return 11;
        }
        dest = ctx.fs.get(destAbs);
      }
      const contentsOnly = n.t === 'd' && s.endsWith('/');
      const target = dest?.t === 'd' && !contentsOnly ? join(destAbs, basename(sAbs)) : destAbs;
      // Корень списка файлов: при `src/` пути считаются от содержимого, при `src` от имени каталога.
      const base = contentsOnly ? sAbs : dirname(sAbs);
      if (n.t === 'd' && isInside(target, sAbs) && target !== sAbs) {
        ctx.err(`rsync: [Receiver] cannot copy a directory into itself\n`);
        errors = true;
        continue;
      }
      const r = copyInto(ctx.fs, sAbs, n, target, {
        perms,
        times,
        skipSame: true,
        report: (src, _dst, node) => {
          const rel = src === base ? './' : src.slice(base === '/' ? 1 : base.length + 1) + (node.t === 'd' ? '/' : '');
          listed.push(rel);
          total += node.t === 'f' ? new TextEncoder().encode(node.data ?? '').length : 0;
        },
      });
      if (r) {
        ctx.err(`rsync: [Receiver] open "${r.at}" failed: ${ERR_TEXT[r.err]} (13)\n`);
        errors = true;
      }
    }
    if (verbose) {
      for (const l of listed) ctx.out(l + '\n');
      const sent = total + 60 + listed.length * 20;
      ctx.out(`\nsent ${fmtNum(sent)} bytes  received ${fmtNum(19 + listed.length * 6)} bytes  ${fmtNum(Math.round(sent * 2))}.00 bytes/sec\n`);
      ctx.out(`total size is ${fmtNum(total)}  speedup is ${(total / Math.max(sent, 1)).toFixed(2)}\n`);
    }
    if (errors) {
      ctx.err('rsync error: some files/attrs were not transferred (see previous errors) (code 23) at main.c(1338) [sender=3.2.7]\n');
      return 23;
    }
    return 0;
  },
};

export const mv: Command = {
  name: 'mv',
  group: 'extra',
  summary: 'переместить или переименовать',
  usage: `Usage: mv [OPTION]... SOURCE DEST
  or:  mv [OPTION]... SOURCE... DIRECTORY
Rename SOURCE to DEST, or move SOURCE(s) to DIRECTORY.

  -f, --force          do not prompt before overwriting
  -n, --no-clobber     do not overwrite an existing file
  -v, --verbose        explain what is being done`,
  run(ctx: Ctx) {
    const o = parseOpts('mv', ctx.args, { flags: 'fnvi', long: { force: 'f', 'no-clobber': 'n', verbose: 'v', interactive: 'i' } });
    if (typeof o === 'string') return ctx.err(o + '\n'), 1;
    const ops = o.operands;
    if (!ops.length) return ctx.err(missingOperand('mv', 'file operand')), 1;
    if (ops.length === 1) return ctx.err(`mv: missing destination file operand after '${ops[0]}'\nTry 'mv --help' for more information.\n`), 1;
    const destOp = ops[ops.length - 1];
    const destAbs = ctx.resolve(destOp);
    const destNode = ctx.fs.get(destAbs);
    const intoDir = destNode?.t === 'd';
    const sources = ops.slice(0, -1);
    if (sources.length > 1 && !intoDir) {
      ctx.err(`mv: target '${destOp}' is not a directory\n`);
      return 1;
    }
    let code = 0;
    for (const s of sources) {
      const sAbs = ctx.resolve(s);
      const n = ctx.fs.lookup(sAbs);
      if (isErr(n)) {
        ctx.err(`mv: cannot stat '${s}': ${ERR_TEXT[n]}\n`);
        code = 1;
        continue;
      }
      const target = intoDir ? join(destAbs, basename(sAbs)) : destAbs;
      const tShown = intoDir ? destOp.replace(/\/+$/, '') + '/' + basename(sAbs) : destOp;
      if (target === sAbs) {
        ctx.err(`mv: '${s}' and '${tShown}' are the same file\n`);
        code = 1;
        continue;
      }
      if (n.t === 'd' && isInside(target, sAbs)) {
        ctx.err(`mv: cannot move '${s}' to a subdirectory of itself, '${tShown}'\n`);
        code = 1;
        continue;
      }
      const ex = ctx.fs.get(target);
      if (ex) {
        if (o.flags.has('n')) continue;
        if (ex.t === 'd' && n.t === 'f') {
          ctx.err(`mv: cannot overwrite directory '${tShown}' with non-directory\n`);
          code = 1;
          continue;
        }
        if (ex.t === 'f' && n.t === 'd') {
          ctx.err(`mv: cannot overwrite non-directory '${tShown}' with directory '${s}'\n`);
          code = 1;
          continue;
        }
        if (ex.t === 'd' && Object.keys(ex.kids!).length) {
          ctx.err(`mv: cannot move '${s}' to '${tShown}': Directory not empty\n`);
          code = 1;
          continue;
        }
      }
      const err = ctx.fs.detach(sAbs);
      if (err) {
        ctx.err(`mv: cannot move '${s}' to '${tShown}': ${ERR_TEXT[err]}\n`);
        code = 1;
        continue;
      }
      const err2 = ctx.fs.put(target, n);
      if (err2) {
        ctx.fs.put(sAbs, n);
        ctx.err(`mv: cannot move '${s}' to '${tShown}': ${ERR_TEXT[err2]}\n`);
        code = 1;
        continue;
      }
      if (o.flags.has('v')) ctx.out(`renamed '${s}' -> '${tShown}'\n`);
    }
    return code;
  },
};
