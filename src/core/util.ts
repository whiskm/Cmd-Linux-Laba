import { UMASK } from './fs';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const p2 = (n: number) => String(n).padStart(2, '0');

/** Дата в формате `ls -l`: `Sep  1 09:00` для свежих файлов и `Sep  1  2025` для старых. */
export function lsDate(ms: number, now = Date.now()): string {
  const d = new Date(ms);
  const head = `${MONTHS[d.getMonth()]} ${String(d.getDate()).padStart(2)}`;
  const halfYear = 182 * 24 * 3600 * 1000;
  if (Math.abs(now - ms) < halfYear) return `${head} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
  return `${head}  ${d.getFullYear()}`;
}

/** Вывод команды `date`: `Tue Dec  1 12:00:00 GMT+3 2026`. */
export function dateString(ms = Date.now()): string {
  const d = new Date(ms);
  let tz = '';
  try {
    tz = new Intl.DateTimeFormat('en-US', { timeZoneName: 'short' }).formatToParts(d).find((p) => p.type === 'timeZoneName')?.value ?? '';
  } catch {
    tz = 'UTC';
  }
  return `${DAYS[d.getDay()]} ${MONTHS[d.getMonth()]} ${String(d.getDate()).padStart(2)} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())} ${tz} ${d.getFullYear()}`;
}

export function humanSize(n: number): string {
  if (n < 1024) return String(n);
  const units = ['K', 'M', 'G'];
  let v = n;
  let u = -1;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return (v < 10 ? v.toFixed(1) : Math.round(v).toString()) + units[u];
}

/**
 * Права в виде числа из восьмеричной (`755`) или символьной (`u+x,go-w`) записи.
 * `null` означает неверную запись.
 */
export function parseMode(spec: string, cur: number, isDir: boolean): number | null {
  if (/^[0-7]{1,4}$/.test(spec)) return parseInt(spec, 8);
  let mode = cur;
  for (const clause of spec.split(',')) {
    const m = /^([ugoa]*)((?:[-+=][rwxXt]*)+)$/.exec(clause);
    if (!m) return null;
    const whoStr = m[1] || 'a';
    const noWho = !m[1];
    const shifts = new Set<number>();
    for (const w of whoStr) {
      if (w === 'u' || w === 'a') shifts.add(6);
      if (w === 'g' || w === 'a') shifts.add(3);
      if (w === 'o' || w === 'a') shifts.add(0);
    }
    for (const op of m[2].matchAll(/([-+=])([rwxXt]*)/g)) {
      let bits = 0;
      let sticky = 0;
      for (const p of op[2]) {
        if (p === 'r') bits |= 4;
        if (p === 'w') bits |= 2;
        if (p === 'x') bits |= 1;
        if (p === 'X' && (isDir || mode & 0o111)) bits |= 1;
        if (p === 't') sticky = 0o1000;
      }
      let val = 0;
      let who = 0;
      for (const s of shifts) {
        val |= bits << s;
        who |= 7 << s;
      }
      // Без указания «кого» chmod учитывает umask: `chmod +w` даёт право только владельцу.
      if (noWho) val &= ~UMASK;
      if (op[1] === '+') mode |= val | sticky;
      else if (op[1] === '-') mode &= ~(val | sticky);
      else mode = (mode & ~who) | val | sticky;
    }
  }
  return mode;
}

export function octal(mode: number): string {
  return '0' + (mode & 0o7777).toString(8).padStart(3, '0');
}

/** Строки текста без завершающего перевода строки. */
export function lines(text: string): string[] {
  if (!text) return [];
  return (text.endsWith('\n') ? text.slice(0, -1) : text).split('\n');
}

/** Раскладка по колонкам как у `ls -C`. `len` задаёт видимую длину текста без цветовых кодов. */
export function columns(items: { text: string; len: number }[], width: number): string {
  if (!items.length) return '';
  const total = items.reduce((a, n) => a + n.len + 2, 0) - 2;
  if (total <= width) return items.map((x) => x.text).join('  ') + '\n';
  for (let rows = 2; rows <= items.length; rows++) {
    const cols = Math.ceil(items.length / rows);
    const widths: number[] = [];
    for (let c = 0; c < cols; c++) widths.push(Math.max(...items.slice(c * rows, c * rows + rows).map((n) => n.len)) + 2);
    if (widths.reduce((a, b) => a + b, 0) - 2 > width && rows < items.length) continue;
    let out = '';
    for (let r = 0; r < rows; r++) {
      let line = '';
      for (let c = 0; c < cols; c++) {
        const it = items[c * rows + r];
        if (!it) continue;
        const last = c === cols - 1 || !items[(c + 1) * rows + r];
        line += it.text + (last ? '' : ' '.repeat(widths[c] - it.len));
      }
      out += line + '\n';
    }
    return out;
  }
  return items.map((x) => x.text).join('\n') + '\n';
}
