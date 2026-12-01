import { basename, dirname, join, split } from './path';

/** Узел виртуальной ФС. Компактные имена полей уменьшают размер сохранения в localStorage. */
export interface FNode {
  t: 'd' | 'f';
  /** Биты прав, включая sticky (0o1000). */
  mode: number;
  /** Время изменения, мс. */
  mtime: number;
  /** Владелец. `undefined` означает текущего пользователя. */
  owner?: string;
  /** Содержимое файла. */
  data?: string;
  /** Дочерние узлы каталога. */
  kids?: Record<string, FNode>;
}

export type Err = 'ENOENT' | 'EEXIST' | 'ENOTDIR' | 'EISDIR' | 'ENOTEMPTY' | 'EACCES' | 'EINVAL';

export const ERR_TEXT: Record<Err, string> = {
  ENOENT: 'No such file or directory',
  EEXIST: 'File exists',
  ENOTDIR: 'Not a directory',
  EISDIR: 'Is a directory',
  ENOTEMPTY: 'Directory not empty',
  EACCES: 'Permission denied',
  EINVAL: 'Invalid argument',
};

export const isErr = (v: unknown): v is Err => typeof v === 'string' && v in ERR_TEXT;

export const UMASK = 0o022;
export const FILE_MODE = 0o666 & ~UMASK;
export const DIR_MODE = 0o777 & ~UMASK;

export function dirNode(mode = DIR_MODE, mtime = Date.now(), owner?: string): FNode {
  const n: FNode = { t: 'd', mode, mtime, kids: {} };
  if (owner) n.owner = owner;
  return n;
}

export function fileNode(data = '', mode = FILE_MODE, mtime = Date.now(), owner?: string): FNode {
  const n: FNode = { t: 'f', mode, mtime, data };
  if (owner) n.owner = owner;
  return n;
}

export function cloneNode(n: FNode): FNode {
  return structuredClone(n);
}

/** Права текущего пользователя на узел: 3 бита rwx. */
function permBits(n: FNode): number {
  return n.owner ? n.mode & 7 : (n.mode >> 6) & 7;
}
export const canRead = (n: FNode) => (permBits(n) & 4) !== 0;
export const canWrite = (n: FNode) => (permBits(n) & 2) !== 0;
export const canExec = (n: FNode) => (permBits(n) & 1) !== 0;

let lastTime = 0;
/** Строго растущее время в мс: две операции подряд никогда не получают одинаковую метку. */
export function monotonicNow(): number {
  const t = Date.now();
  lastTime = t > lastTime ? t : lastTime + 1;
  return lastTime;
}

export class VFS {
  root: FNode;
  /** Счётчик изменений. Интерфейс перерисовывает дерево, когда он растёт. */
  version = 0;
  now: () => number = monotonicNow;
  private listeners = new Set<() => void>();

  constructor(root?: FNode) {
    this.root = root ?? dirNode(0o755, Date.now(), 'root');
  }

  static fromJSON(json: string): VFS {
    return new VFS(JSON.parse(json) as FNode);
  }

  toJSON(): string {
    return JSON.stringify(this.root);
  }

  clone(): VFS {
    const v = new VFS(cloneNode(this.root));
    v.now = this.now;
    return v;
  }

  /** Заменяет всё дерево содержимым другой ФС. Слушатели сохраняются. */
  replaceWith(other: VFS) {
    this.root = cloneNode(other.root);
    this.touched();
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  touched() {
    this.version++;
    for (const fn of this.listeners) fn();
  }

  get(abs: string): FNode | null {
    let n: FNode = this.root;
    for (const seg of split(abs)) {
      if (n.t !== 'd') return null;
      const next: FNode | undefined = n.kids![seg];
      if (!next) return null;
      n = next;
    }
    return n;
  }

  /** Как `get`, но объясняет, почему узла нет: ENOENT или ENOTDIR на промежуточном сегменте. */
  lookup(abs: string): FNode | Err {
    let n: FNode = this.root;
    for (const seg of split(abs)) {
      if (n.t !== 'd') return 'ENOTDIR';
      const next: FNode | undefined = n.kids![seg];
      if (!next) return 'ENOENT';
      n = next;
    }
    return n;
  }

  exists(abs: string) {
    return this.get(abs) !== null;
  }
  isDir(abs: string) {
    return this.get(abs)?.t === 'd';
  }
  isFile(abs: string) {
    return this.get(abs)?.t === 'f';
  }

  /** Имена в каталоге по алфавиту (как `ls` с LC_COLLATE=C). */
  list(abs: string): string[] {
    const n = this.get(abs);
    if (!n || n.t !== 'd') return [];
    return Object.keys(n.kids!).sort();
  }

  /** Каталог-родитель для создания или удаления записи `abs`. */
  private parentFor(abs: string, needWrite: boolean): FNode | Err {
    if (abs === '/') return 'EEXIST';
    const p = this.lookup(dirname(abs));
    if (isErr(p)) return p;
    if (p.t !== 'd') return 'ENOTDIR';
    if (needWrite && !(canWrite(p) && canExec(p))) return 'EACCES';
    return p;
  }

  mkdir(abs: string, mode = DIR_MODE): Err | null {
    const p = this.parentFor(abs, false);
    if (isErr(p)) return p;
    if (p.kids![basename(abs)]) return 'EEXIST';
    if (!(canWrite(p) && canExec(p))) return 'EACCES';
    p.kids![basename(abs)] = dirNode(mode, this.now());
    p.mtime = this.now();
    this.touched();
    return null;
  }

  /** `mkdir -p`: создаёт недостающие каталоги и возвращает список созданных. */
  mkdirp(abs: string, mode = DIR_MODE): { created: string[]; err: Err | null } {
    const created: string[] = [];
    let cur = '/';
    const segs = split(abs);
    for (let i = 0; i < segs.length; i++) {
      cur = join(cur, segs[i]);
      const n = this.get(cur);
      if (n) {
        if (n.t !== 'd') return { created, err: i === segs.length - 1 ? 'EEXIST' : 'ENOTDIR' };
        continue;
      }
      // Промежуточные каталоги создаются с правами по умолчанию, последний с запрошенными.
      const err = this.mkdir(cur, i === segs.length - 1 ? mode : DIR_MODE);
      if (err) return { created, err };
      created.push(cur);
    }
    return { created, err: null };
  }

  readFile(abs: string): string | Err {
    const n = this.lookup(abs);
    if (isErr(n)) return n;
    if (n.t === 'd') return 'EISDIR';
    if (!canRead(n)) return 'EACCES';
    return n.data ?? '';
  }

  writeFile(abs: string, data: string, opts: { append?: boolean; mode?: number } = {}): Err | null {
    const n = this.lookup(abs);
    if (n === 'ENOTDIR') return 'ENOTDIR';
    if (!isErr(n)) {
      if (n.t === 'd') return 'EISDIR';
      if (!canWrite(n)) return 'EACCES';
      n.data = opts.append ? (n.data ?? '') + data : data;
      n.mtime = this.now();
      this.touched();
      return null;
    }
    const p = this.parentFor(abs, true);
    if (isErr(p)) return p;
    p.kids![basename(abs)] = fileNode(data, opts.mode ?? FILE_MODE, this.now());
    p.mtime = this.now();
    this.touched();
    return null;
  }

  /** `touch`: создаёт пустой файл или обновляет время изменения. */
  touch(abs: string): Err | null {
    const n = this.get(abs);
    if (n) {
      n.mtime = this.now();
      this.touched();
      return null;
    }
    return this.writeFile(abs, '');
  }

  unlink(abs: string): Err | null {
    const n = this.lookup(abs);
    if (isErr(n)) return n;
    if (n.t === 'd') return 'EISDIR';
    return this.detach(abs);
  }

  rmdir(abs: string): Err | null {
    const n = this.lookup(abs);
    if (isErr(n)) return n;
    if (n.t !== 'd') return 'ENOTDIR';
    if (Object.keys(n.kids!).length) return 'ENOTEMPTY';
    if (abs === '/') return 'EACCES';
    return this.detach(abs);
  }

  /** Удаляет запись из родителя без проверок типа. Право записи в родителя обязательно. */
  detach(abs: string): Err | null {
    const p = this.parentFor(abs, true);
    if (isErr(p)) return p;
    if (!p.kids![basename(abs)]) return 'ENOENT';
    delete p.kids![basename(abs)];
    p.mtime = this.now();
    this.touched();
    return null;
  }

  /** Кладёт готовый узел по пути. Используется копированием и перемещением. */
  put(abs: string, node: FNode): Err | null {
    const p = this.parentFor(abs, true);
    if (isErr(p)) return p;
    p.kids![basename(abs)] = node;
    p.mtime = this.now();
    this.touched();
    return null;
  }

  chmod(abs: string, mode: number): Err | null {
    const n = this.lookup(abs);
    if (isErr(n)) return n;
    if (n.owner) return 'EACCES';
    n.mode = mode;
    this.touched();
    return null;
  }

  /** Обходит поддерево в порядке «каталог, затем содержимое». */
  walk(abs: string, fn: (path: string, node: FNode, depth: number) => void, depth = 0) {
    const n = this.get(abs);
    if (!n) return;
    fn(abs, n, depth);
    if (n.t === 'd') for (const name of Object.keys(n.kids!).sort()) this.walk(join(abs, name), fn, depth + 1);
  }
}

/** Размер содержимого в байтах UTF-8, как его показывает `ls -l`. */
export function byteSize(n: FNode): number {
  if (n.t === 'd') return 4096;
  return new TextEncoder().encode(n.data ?? '').length;
}

/** Строка прав для `ls -l`: `drwxr-xr-x`. */
export function modeString(n: FNode): string {
  const m = n.mode;
  const rwx = (b: number) => (b & 4 ? 'r' : '-') + (b & 2 ? 'w' : '-') + (b & 1 ? 'x' : '-');
  let s = (n.t === 'd' ? 'd' : '-') + rwx(m >> 6) + rwx(m >> 3) + rwx(m);
  if (m & 0o1000) s = s.slice(0, 9) + (m & 1 ? 't' : 'T');
  return s;
}

/** Сравнение двух поддеревьев по структуре и содержимому. `withMeta` также сравнивает права и время. */
export function sameTree(a: FNode | null, b: FNode | null, withMeta = false): boolean {
  if (!a || !b || a.t !== b.t) return false;
  if (withMeta && (a.mode !== b.mode || a.mtime !== b.mtime)) return false;
  if (a.t === 'f') return (a.data ?? '') === (b.data ?? '');
  const ka = Object.keys(a.kids!).sort();
  const kb = Object.keys(b.kids!).sort();
  if (ka.join('\0') !== kb.join('\0')) return false;
  return ka.every((k) => sameTree(a.kids![k], b.kids![k], withMeta));
}
