/** Разбор опций в стиле GNU getopt: склейка `-rf`, значения `-m 755` и `-m755`, длинные `--mode=755`. */

export interface OptSpec {
  /** Короткие флаги без значения, например `'pvrRf'`. */
  flags?: string;
  /** Короткие опции со значением, например `'mn'`. */
  values?: string;
  /** Длинные имена: `{ parents: 'p', 'mode=': 'm' }`. Знак `=` в ключе означает, что нужно значение. */
  long?: Record<string, string>;
}

export interface Parsed {
  flags: Set<string>;
  values: Map<string, string>;
  operands: string[];
  help: boolean;
}

const tryHelp = (cmd: string) => `Try '${cmd} --help' for more information.`;

export function parseOpts(cmd: string, args: string[], spec: OptSpec): Parsed | string {
  const res: Parsed = { flags: new Set(), values: new Map(), operands: [], help: false };
  const flags = spec.flags ?? '';
  const vals = spec.values ?? '';
  const long = spec.long ?? {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') {
      res.operands.push(...args.slice(i + 1));
      break;
    }
    if (a.startsWith('--')) {
      const [name, inline] = a.slice(2).split(/=(.*)/s, 2);
      if (name === 'help') {
        res.help = true;
        continue;
      }
      if (long[name] !== undefined) {
        res.flags.add(long[name]);
        continue;
      }
      if (long[name + '='] !== undefined) {
        const v = inline ?? args[++i];
        if (v === undefined) return `${cmd}: option '--${name}' requires an argument\n${tryHelp(cmd)}`;
        res.values.set(long[name + '='], v);
        continue;
      }
      return `${cmd}: unrecognized option '${a}'\n${tryHelp(cmd)}`;
    }
    if (a.startsWith('-') && a.length > 1) {
      for (let k = 1; k < a.length; k++) {
        const ch = a[k];
        if (vals.includes(ch)) {
          const v = k + 1 < a.length ? a.slice(k + 1) : args[++i];
          if (v === undefined) return `${cmd}: option requires an argument -- '${ch}'\n${tryHelp(cmd)}`;
          res.values.set(ch, v);
          break;
        }
        if (!flags.includes(ch)) return `${cmd}: invalid option -- '${ch}'\n${tryHelp(cmd)}`;
        res.flags.add(ch);
      }
      continue;
    }
    res.operands.push(a);
  }
  return res;
}

export const missingOperand = (cmd: string, what = 'operand') => `${cmd}: missing ${what}\n${tryHelp(cmd)}\n`;
