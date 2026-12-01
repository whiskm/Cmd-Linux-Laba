/** Работа с путями виртуальной ФС. Все пути внутри ядра абсолютные и нормализованные. */

export function split(abs: string): string[] {
  return abs.split('/').filter(Boolean);
}

/** Склеивает сегменты, убирает `.` и `..`. Выход за корень остаётся в корне, как в Linux. */
export function normalize(p: string): string {
  const out: string[] = [];
  for (const seg of p.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return '/' + out.join('/');
}

/** Разрешает путь `p` относительно `cwd`, раскрывает `~` в `home`. */
export function resolve(cwd: string, p: string, home: string): string {
  if (p === '~' || p.startsWith('~/')) p = home + p.slice(1);
  return normalize(p.startsWith('/') ? p : cwd + '/' + p);
}

export function dirname(abs: string): string {
  const s = split(abs);
  s.pop();
  return '/' + s.join('/');
}

export function basename(abs: string): string {
  const s = split(abs);
  return s.length ? s[s.length - 1] : '/';
}

export function join(a: string, b: string): string {
  return normalize(a + '/' + b);
}

/** Путь для приглашения и вывода: домашний каталог заменяется на `~`. */
export function tildify(abs: string, home: string): string {
  if (abs === home) return '~';
  if (abs.startsWith(home + '/')) return '~' + abs.slice(home.length);
  return abs;
}

/** Путь относительно домашнего каталога, для текста заданий. */
export function relToHome(abs: string, home: string): string {
  if (abs === home) return '~';
  if (abs.startsWith(home + '/')) return abs.slice(home.length + 1);
  return abs;
}

export function isInside(child: string, parent: string): boolean {
  return child === parent || child.startsWith(parent === '/' ? '/' : parent + '/');
}
