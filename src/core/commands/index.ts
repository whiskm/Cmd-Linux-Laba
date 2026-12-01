import type { Command } from '../shell';
import { cp, mv, rsync } from './copy';
import { cat, echo, mkdir, rm, rmdir, shred, touch } from './files';
import { clear, date, help, history, hostname, man, reset, whoami } from './misc';
import { cd, ls, nano, pwd, tree, vi, vim } from './nav';
import { chmod, find, grep, head, tail, wc } from './text';

/** Порядок совпадает с разделами методички. */
export const CORE = [mkdir, touch, echo, cat, nano, vim, rmdir, rm, shred, cp, rsync];
export const EXTRA = [mv, chmod, grep, find, head, tail, wc];
export const SERVICE = [ls, cd, pwd, tree, clear, history, help, man, whoami, hostname, date, reset];

export const EXTRA_NAMES = EXTRA.map((c) => c.name);

export function buildRegistry(): Map<string, Command> {
  const m = new Map<string, Command>();
  for (const c of [...CORE, ...EXTRA, ...SERVICE, vi]) m.set(c.name, c);
  return m;
}
