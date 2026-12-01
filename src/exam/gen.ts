import { dirNode, fileNode, isErr, VFS, type FNode } from '../core/fs';
import { basename, dirname, join, relToHome } from '../core/path';
import type { CmdRecord } from '../core/shell';
import { pick, shuffle, type Rng } from './rng';

/** Объект, который должен существовать в начале задания. Если его нет, зачёт создаёт его сам. */
export interface Pre {
  path: string;
  type: 'd' | 'f';
  data?: string;
  mode?: number;
}

export interface Need {
  test: (r: CmdRecord) => boolean;
  /** Что сказать студенту, если результат верный, а способ нет. */
  msg: string;
}

export interface Task {
  id: string;
  /** Команда, к которой задание относится в статистике. */
  topic: string;
  /** Текст задания. Пути и команды в обратных кавычках. */
  text: string;
  /** Пример решения. */
  hint: string;
  pre: Pre[];
  /** Проверка итогового состояния. `start` хранит ФС на момент начала задания. */
  check?: (fs: VFS, start: VFS) => boolean;
  /** Требование к способу: какая команда и с какими опциями. */
  need?: Need;
  /** Решение для кнопки «Пропустить». */
  apply: (fs: VFS) => void;
}

export interface Template {
  id: string;
  topic: string;
  level: 1 | 2 | 3;
  make: (g: Gen) => Omit<Task, 'id' | 'topic' | 'pre'> | null;
}

export const DIR_NAMES = ['project', 'backup', 'archive', 'data', 'docs', 'photos', 'music', 'reports', 'temp', 'labs', 'homework', 'notes', 'configs', 'logs', 'old', 'work', 'study', 'scripts', 'results', 'drafts'];
export const SUB_NAMES = ['src', 'lib', 'test', 'img', 'css', 'bin', '2026', 'week1', 'final', 'raw', 'part1', 'misc'];
export const FILE_NAMES = ['report.txt', 'todo.txt', 'readme.md', 'main.c', 'list.txt', 'essay.txt', 'index.html', 'style.css', 'app.py', 'config.cfg', 'plan.txt', 'answers.txt', 'task.txt', 'diary.txt', 'table.csv', 'result.txt', 'info.txt', 'draft.txt', 'links.txt', 'summary.txt'];
export const TEXTS = ['Hello Linux', 'Lab 3', 'Variant 7', 'Informatics', 'test passed', 'Linux is fun', 'first line', 'TODO finish lab', 'Group IVT-21', 'Done'];

/**
 * Контекст генерации. Держит модель ФС, которая повторяет ожидаемое состояние после каждого задания,
 * и собирает предусловия текущего задания.
 */
export class Gen {
  pre: Pre[] = [];
  private used = new Set<string>();

  constructor(
    public rng: Rng,
    public fs: VFS,
    public home: string,
    public level: number,
  ) {}

  pick<T>(arr: readonly T[]): T {
    return pick(this.rng, arr);
  }
  shuffle<T>(arr: readonly T[]): T[] {
    return shuffle(this.rng, arr);
  }
  chance(p: number) {
    return this.rng() < p;
  }

  abs(rel: string) {
    return join(this.home, rel);
  }
  /** Путь для текста задания: относительно домашнего каталога. */
  rel(abs: string) {
    return relToHome(abs, this.home);
  }

  private under(pred: (n: FNode) => boolean): string[] {
    const out: string[] = [];
    this.fs.walk(this.home, (p, n) => {
      if (p !== this.home && pred(n) && !n.owner) out.push(p);
    });
    return out;
  }

  /** Каталоги внутри домашнего. */
  dirs(filter: (abs: string, n: FNode) => boolean = () => true): string[] {
    return this.under((n) => n.t === 'd').filter((p) => filter(p, this.fs.get(p)!));
  }
  files(filter: (abs: string, n: FNode) => boolean = () => true): string[] {
    return this.under((n) => n.t === 'f').filter((p) => filter(p, this.fs.get(p)!) && (this.fs.get(p)!.mode & 0o600) === 0o600);
  }
  emptyDirs() {
    return this.dirs((_, n) => !Object.keys(n.kids!).length);
  }
  fullDirs() {
    return this.dirs((_, n) => Object.keys(n.kids!).length > 0);
  }

  /** Имя, которого нет в каталоге `parent` и которое ещё не встречалось в этом варианте. */
  fresh(parent: string, pool: readonly string[]): string {
    const free = pool.filter((n) => !this.used.has(n) && !this.fs.exists(join(parent, n)));
    let name = free.length ? this.pick(free) : '';
    if (!name) {
      const base = this.pick(pool);
      const dot = base.lastIndexOf('.');
      for (let i = 2; ; i++) {
        name = dot > 0 ? `${base.slice(0, dot)}${i}${base.slice(dot)}` : `${base}${i}`;
        if (!this.fs.exists(join(parent, name)) && !this.used.has(name)) break;
      }
    }
    this.used.add(name);
    return name;
  }

  /** Каталог для новых объектов: домашний или один из существующих. */
  someParent(): string {
    const ds = this.dirs((p) => p.split('/').length <= this.home.split('/').length + 2);
    return this.chance(0.5) || !ds.length ? this.home : this.pick(ds);
  }

  /** Использует существующий каталог или файл модели и запоминает его как предусловие. */
  use(abs: string): string {
    const n = this.fs.get(abs);
    if (n) this.addPre(abs, n);
    return abs;
  }

  private addPre(abs: string, n: FNode) {
    // Родительские каталоги тоже должны существовать.
    const parent = dirname(abs);
    if (parent !== this.home && parent.startsWith(this.home + '/') && !this.pre.some((p) => p.path === parent)) {
      const pn = this.fs.get(parent);
      if (pn) this.addPre(parent, pn);
    }
    if (this.pre.some((p) => p.path === abs)) return;
    this.pre.push(n.t === 'd' ? { path: abs, type: 'd', mode: n.mode } : { path: abs, type: 'f', data: n.data ?? '', mode: n.mode });
  }

  /** Создаёт каталог в модели и добавляет его в предусловия. */
  ensureDir(abs: string, mode = 0o755): string {
    this.fs.mkdirp(abs, mode);
    return this.use(abs);
  }

  ensureFile(abs: string, data = '', mode = 0o644): string {
    this.fs.mkdirp(dirname(abs));
    this.fs.writeFile(abs, data);
    this.fs.get(abs)!.mode = mode;
    return this.use(abs);
  }

  /** Существующий файл модели или новый файл с текстом. */
  someFile(filter: (abs: string, n: FNode) => boolean = () => true, data?: string): string {
    const fs = this.files(filter);
    if (fs.length && this.chance(0.8)) return this.use(this.pick(fs));
    const parent = this.someParent();
    if (parent !== this.home) this.use(parent);
    return this.ensureFile(join(parent, this.fresh(parent, FILE_NAMES)), data ?? this.pick(TEXTS) + '\n');
  }

  /** Существующий непустой каталог или новый каталог с парой файлов. */
  someFullDir(exclude: (abs: string) => boolean = () => false): string {
    const ds = this.fullDirs().filter((d) => !exclude(d) && this.files((f) => f.startsWith(d + '/')).length > 0);
    if (ds.length && this.chance(0.7)) {
      const d = this.pick(ds);
      this.fs.walk(d, (p) => this.use(p));
      return d;
    }
    const d = this.ensureDir(this.abs(this.fresh(this.home, DIR_NAMES)));
    for (let i = 0; i < 2; i++) this.ensureFile(join(d, this.fresh(d, FILE_NAMES)), this.pick(TEXTS) + '\n');
    return d;
  }

  someDir(exclude: (abs: string) => boolean = () => false): string {
    const ds = this.dirs((p) => !exclude(p));
    if (ds.length && this.chance(0.8)) return this.use(this.pick(ds));
    return this.ensureDir(this.abs(this.fresh(this.home, DIR_NAMES)));
  }

  someEmptyDir(exclude: (abs: string) => boolean = () => false): string {
    const ds = this.emptyDirs().filter((d) => !exclude(d));
    if (ds.length && this.chance(0.7)) return this.use(this.pick(ds));
    let parent = this.someParent();
    if (exclude(parent)) parent = this.home;
    if (parent !== this.home) this.use(parent);
    return this.ensureDir(join(parent, this.fresh(parent, [...DIR_NAMES, ...SUB_NAMES])));
  }
}

/** Применяет предусловия к ФС студента. Возвращает список восстановленных путей. */
export function applyPre(fs: VFS, pre: Pre[]): string[] {
  const restored: string[] = [];
  for (const p of pre) {
    const n = fs.get(p.path);
    if (n && n.t === p.type) continue;
    if (n) {
      // На месте каталога файл или наоборот: заменяем.
      fs.detach(p.path);
    }
    fs.mkdirp(dirname(p.path));
    const parent = fs.get(dirname(p.path));
    if (!parent || parent.t !== 'd') continue;
    parent.kids![basename(p.path)] = p.type === 'd' ? dirNode(p.mode ?? 0o755, fs.now()) : fileNode(p.data ?? '', p.mode ?? 0o644, fs.now());
    fs.touched();
    restored.push(p.path);
  }
  return restored;
}

/* ---------- Помощники для проверки способа выполнения ---------- */

export const VIM = ['vim', 'vi'];

/** Есть ли у команды короткий флаг `ch` (в т.ч. в склейке `-rf`) или длинный `--long`. */
export function flag(r: CmdRecord, ch: string, long?: string): boolean {
  for (const a of r.args) {
    if (a === '--') break;
    if (long && (a === '--' + long || a.startsWith('--' + long + '='))) return true;
    if (/^-[A-Za-z]/.test(a) && !a.startsWith('--')) {
      const letters = /^-([A-Za-z]+)/.exec(a)![1];
      if (letters.includes(ch)) return true;
    }
  }
  return false;
}

/** Значение опции: `-n 5`, `-n5`, `-un5`, `--iterations=5`. */
export function optVal(r: CmdRecord, ch: string, long?: string): string | null {
  for (let i = 0; i < r.args.length; i++) {
    const a = r.args[i];
    if (long && a.startsWith('--' + long + '=')) return a.slice(long.length + 3);
    if (long && a === '--' + long) return r.args[i + 1] ?? null;
    if (!a.startsWith('-') || a.startsWith('--')) continue;
    const idx = a.indexOf(ch, 1);
    if (idx < 0 || !/^[A-Za-z]*$/.test(a.slice(1, idx))) continue;
    return a.slice(idx + 1) || (r.args[i + 1] ?? null);
  }
  return null;
}

export const is = (r: CmdRecord, ...names: string[]) => names.includes(r.name) && r.exit === 0;
export const hasPaths = (r: CmdRecord, ...paths: string[]) => paths.every((p) => r.paths.includes(p));
export const redirTo = (r: CmdRecord, path: string, ...ops: string[]) => r.redirs.some((x) => x.path === path && ops.includes(x.op));

export const exists = (fs: VFS, p: string) => fs.exists(p);
export const isDir = (fs: VFS, p: string) => fs.isDir(p);
export const isFile = (fs: VFS, p: string) => fs.isFile(p);
export const data = (fs: VFS, p: string): string | null => {
  const d = fs.readFile(p);
  return isErr(d) ? null : d;
};
export const sameText = (a: string | null, b: string) => a !== null && a.replace(/\s+$/, '') === b.replace(/\s+$/, '');
