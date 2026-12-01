import { copyInto } from '../core/commands/copy';
import { sameTree, type VFS } from '../core/fs';
import { basename, dirname, join } from '../core/path';
import {
  data,
  DIR_NAMES,
  exists,
  FILE_NAMES,
  flag,
  hasPaths,
  is,
  isDir,
  isFile,
  optVal,
  redirTo,
  sameText,
  SUB_NAMES,
  TEXTS,
  VIM,
  type Gen,
  type Template,
} from './gen';

const q = (s: string) => '`' + s + '`';

function copy(fs: VFS, src: string, dst: string, keep = false) {
  const n = fs.get(src);
  if (n) copyInto(fs, src, n, dst, { perms: keep, times: keep });
}

/** Файл с несколькими строками для head, tail, wc и grep. */
const LOG_LINES = ['INFO start', 'ERROR disk full', 'INFO user login', 'WARNING low memory', 'ERROR timeout', 'INFO done', 'TODO check backup'];
function logFile(g: Gen): string {
  const existing = g.files((_, n) => (n.data ?? '').split('\n').length > 5 && /ERROR/.test(n.data ?? ''));
  if (existing.length && g.chance(0.6)) return g.use(g.pick(existing));
  const parent = g.someParent();
  if (parent !== g.home) g.use(parent);
  const name = g.fresh(parent, ['events.log', 'server.log', 'app.log', 'journal.log', 'access.log']);
  const lines = g.shuffle(LOG_LINES).concat(g.shuffle(LOG_LINES).slice(0, 2));
  return g.ensureFile(join(parent, name), lines.join('\n') + '\n');
}

/** Каталог, в который можно положить `name`, отличный от `except`. */
function targetDir(g: Gen, name: string, except: string): string {
  const ds = g.dirs((d) => d !== except && !exists(g.fs, join(d, name)) && !d.startsWith(except + '/'));
  if (ds.length && g.chance(0.7)) return g.use(g.pick(ds));
  return g.ensureDir(g.abs(g.fresh(g.home, DIR_NAMES)));
}

export const TEMPLATES: Template[] = [
  /* ---------------- mkdir ---------------- */
  {
    id: 'mkdir.one',
    topic: 'mkdir',
    level: 1,
    make(g) {
      const d = g.abs(g.fresh(g.home, DIR_NAMES));
      return { text: `Создайте каталог ${q(g.rel(d))}.`, hint: `mkdir ${g.rel(d)}`, check: (fs) => isDir(fs, d), apply: (fs) => void fs.mkdirp(d) };
    },
  },
  {
    id: 'mkdir.inside',
    topic: 'mkdir',
    level: 1,
    make(g) {
      const parent = g.someDir();
      const d = join(parent, g.fresh(parent, SUB_NAMES));
      return { text: `Создайте каталог ${q(basename(d))} внутри каталога ${q(g.rel(parent))}.`, hint: `mkdir ${g.rel(d)}`, check: (fs) => isDir(fs, d), apply: (fs) => void fs.mkdirp(d) };
    },
  },
  {
    id: 'mkdir.many',
    topic: 'mkdir',
    level: 1,
    make(g) {
      const ds = [0, 1, 2].map(() => g.abs(g.fresh(g.home, DIR_NAMES)));
      const names = ds.map((d) => g.rel(d));
      return {
        text: `Создайте одной командой три каталога: ${q(names[0])}, ${q(names[1])} и ${q(names[2])}.`,
        hint: `mkdir ${names.join(' ')}`,
        check: (fs) => ds.every((d) => isDir(fs, d)),
        need: { test: (r) => is(r, 'mkdir') && hasPaths(r, ...ds), msg: 'Все три каталога нужно было создать одной командой mkdir.' },
        apply: (fs) => ds.forEach((d) => fs.mkdirp(d)),
      };
    },
  },
  {
    id: 'mkdir.nested',
    topic: 'mkdir',
    level: 2,
    make(g) {
      const a = g.abs(g.fresh(g.home, DIR_NAMES));
      const b = join(a, g.fresh(a, SUB_NAMES));
      const c = join(b, g.fresh(b, SUB_NAMES));
      return {
        text: `Создайте одной командой вложенные каталоги ${q(g.rel(c))} (каталога ${q(g.rel(a))} ещё нет).`,
        hint: `mkdir -p ${g.rel(c)}`,
        check: (fs) => isDir(fs, c),
        need: { test: (r) => is(r, 'mkdir') && flag(r, 'p', 'parents') && hasPaths(r, c), msg: 'Нужна одна команда mkdir с опцией -p.' },
        apply: (fs) => void fs.mkdirp(c),
      };
    },
  },
  {
    id: 'mkdir.verbose',
    topic: 'mkdir',
    level: 2,
    make(g) {
      const d = g.abs(g.fresh(g.home, DIR_NAMES));
      return {
        text: `Создайте каталог ${q(g.rel(d))} так, чтобы mkdir вывела сообщение о созданном каталоге.`,
        hint: `mkdir -v ${g.rel(d)}`,
        check: (fs) => isDir(fs, d),
        need: { test: (r) => is(r, 'mkdir') && flag(r, 'v', 'verbose') && hasPaths(r, d), msg: 'Сообщение выводит опция -v.' },
        apply: (fs) => void fs.mkdirp(d),
      };
    },
  },
  {
    id: 'mkdir.mode',
    topic: 'mkdir',
    level: 3,
    make(g) {
      const d = g.abs(g.fresh(g.home, DIR_NAMES));
      const mode = g.pick(['700', '750', '711', '775']);
      return {
        text: `Создайте одной командой каталог ${q(g.rel(d))} с правами доступа ${q(mode)}.`,
        hint: `mkdir -m ${mode} ${g.rel(d)}`,
        check: (fs) => isDir(fs, d) && fs.get(d)!.mode === parseInt(mode, 8),
        need: { test: (r) => is(r, 'mkdir') && flag(r, 'm', 'mode') && hasPaths(r, d), msg: 'Права при создании задаёт опция -m.' },
        apply: (fs) => {
          fs.mkdirp(d);
          fs.get(d)!.mode = parseInt(mode, 8);
        },
      };
    },
  },

  /* ---------------- touch ---------------- */
  {
    id: 'touch.one',
    topic: 'touch',
    level: 1,
    make(g) {
      const parent = g.someParent();
      if (parent !== g.home) g.use(parent);
      const f = join(parent, g.fresh(parent, FILE_NAMES));
      return {
        text: `Создайте пустой файл ${q(g.rel(f))}.`,
        hint: `touch ${g.rel(f)}`,
        check: (fs) => isFile(fs, f) && data(fs, f) === '',
        apply: (fs) => void fs.writeFile(f, ''),
      };
    },
  },
  {
    id: 'touch.many',
    topic: 'touch',
    level: 1,
    make(g) {
      const parent = g.someDir();
      const fs3 = [0, 1, 2].map(() => join(parent, g.fresh(parent, FILE_NAMES)));
      const names = fs3.map((f) => basename(f));
      return {
        text: `Создайте одной командой пустые файлы ${q(names[0])}, ${q(names[1])} и ${q(names[2])} в каталоге ${q(g.rel(parent))}.`,
        hint: `touch ${fs3.map((f) => g.rel(f)).join(' ')}`,
        check: (fs) => fs3.every((f) => isFile(fs, f)),
        need: { test: (r) => r.exit === 0 && hasPaths(r, ...fs3), msg: 'Все три файла нужно было создать одной командой (touch с тремя именами).' },
        apply: (fs) => fs3.forEach((f) => fs.writeFile(f, '')),
      };
    },
  },
  {
    id: 'touch.abs',
    topic: 'touch',
    level: 2,
    make(g) {
      const parent = g.someDir();
      const f = join(parent, g.fresh(parent, FILE_NAMES));
      return {
        text: `Создайте пустой файл ${q(basename(f))} в каталоге ${q(g.rel(parent))}, указав абсолютный путь к файлу.`,
        hint: `touch ${f}`,
        check: (fs) => isFile(fs, f),
        need: { test: (r) => is(r, 'touch') && r.args.includes(f), msg: `Абсолютный путь начинается с корня: ${f}` },
        apply: (fs) => void fs.writeFile(f, ''),
      };
    },
  },
  {
    id: 'touch.update',
    topic: 'touch',
    level: 2,
    make(g) {
      const f = g.someFile((_, n) => !!n.data);
      return {
        text: `Обновите время изменения файла ${q(g.rel(f))}, не меняя его содержимое.`,
        hint: `touch ${g.rel(f)}`,
        check: (fs, start) => isFile(fs, f) && data(fs, f) === data(start, f) && fs.get(f)!.mtime > (start.get(f)?.mtime ?? 0),
        need: { test: (r) => is(r, 'touch') && hasPaths(r, f), msg: 'Время изменения обновляет touch.' },
        apply: (fs) => void fs.touch(f),
      };
    },
  },

  /* ---------------- echo ---------------- */
  {
    id: 'echo.new',
    topic: 'echo',
    level: 1,
    make(g) {
      const parent = g.someParent();
      if (parent !== g.home) g.use(parent);
      const f = join(parent, g.fresh(parent, FILE_NAMES));
      const t = g.pick(TEXTS);
      return {
        text: `С помощью echo создайте файл ${q(g.rel(f))} с текстом ${q(t)}.`,
        hint: `echo "${t}" > ${g.rel(f)}`,
        check: (fs) => sameText(data(fs, f), t),
        need: { test: (r) => is(r, 'echo') && redirTo(r, f, '>', '>>'), msg: 'Нужна команда echo с перенаправлением > в файл.' },
        apply: (fs) => void fs.writeFile(f, t + '\n'),
      };
    },
  },
  {
    id: 'echo.overwrite',
    topic: 'echo',
    level: 2,
    make(g) {
      const f = g.someFile((_, n) => !!n.data);
      const t = g.pick(TEXTS.filter((x) => !(g.fs.get(f)!.data ?? '').includes(x)));
      return {
        text: `Замените содержимое файла ${q(g.rel(f))} одной строкой ${q(t)} (старый текст должен исчезнуть).`,
        hint: `echo "${t}" > ${g.rel(f)}`,
        check: (fs) => sameText(data(fs, f), t),
        apply: (fs) => void fs.writeFile(f, t + '\n'),
      };
    },
  },
  {
    id: 'echo.append',
    topic: 'echo',
    level: 2,
    make(g) {
      const f = g.someFile((_, n) => !!n.data);
      const t = g.pick(TEXTS);
      return {
        text: `Допишите в конец файла ${q(g.rel(f))} строку ${q(t)}, не удаляя его содержимое.`,
        hint: `echo "${t}" >> ${g.rel(f)}`,
        check: (fs, start) => {
          const before = data(start, f) ?? '';
          const now = data(fs, f);
          return now !== null && now.startsWith(before) && now.slice(before.length).trim() === t;
        },
        apply: (fs) => void fs.writeFile(f, t + '\n', { append: true }),
      };
    },
  },

  /* ---------------- cat ---------------- */
  {
    id: 'cat.show',
    topic: 'cat',
    level: 1,
    make(g) {
      const f = g.someFile((_, n) => !!n.data);
      return {
        text: `Выведите на экран содержимое файла ${q(g.rel(f))}.`,
        hint: `cat ${g.rel(f)}`,
        need: { test: (r) => is(r, 'cat') && hasPaths(r, f) && !r.redirs.length, msg: 'Содержимое выводит cat.' },
        apply: () => {},
      };
    },
  },
  {
    id: 'cat.create',
    topic: 'cat',
    level: 2,
    make(g) {
      const parent = g.someParent();
      if (parent !== g.home) g.use(parent);
      const f = join(parent, g.fresh(parent, FILE_NAMES));
      const t = g.pick(TEXTS);
      return {
        text: `Создайте командой cat файл ${q(g.rel(f))} и введите в него строку ${q(t)}. Ввод завершите клавишами Ctrl+D.`,
        hint: `cat > ${g.rel(f)}   затем текст, Enter, Ctrl+D`,
        check: (fs) => sameText(data(fs, f), t),
        need: { test: (r) => is(r, 'cat') && redirTo(r, f, '>', '>>'), msg: 'Нужно было использовать cat > файл.' },
        apply: (fs) => void fs.writeFile(f, t + '\n'),
      };
    },
  },
  {
    id: 'cat.number',
    topic: 'cat',
    level: 3,
    make(g) {
      const f = g.someFile((_, n) => (n.data ?? '').split('\n').length > 2);
      return {
        text: `Выведите содержимое файла ${q(g.rel(f))} с номерами строк.`,
        hint: `cat -n ${g.rel(f)}`,
        need: { test: (r) => is(r, 'cat') && flag(r, 'n', 'number') && hasPaths(r, f), msg: 'Номера строк добавляет cat -n.' },
        apply: () => {},
      };
    },
  },

  /* ---------------- nano / vim ---------------- */
  {
    id: 'nano.create',
    topic: 'nano',
    level: 1,
    make(g) {
      const parent = g.someParent();
      if (parent !== g.home) g.use(parent);
      const f = join(parent, g.fresh(parent, FILE_NAMES));
      const t = g.pick(TEXTS);
      return {
        text: `Создайте в редакторе nano файл ${q(g.rel(f))} со строкой ${q(t)} и сохраните его.`,
        hint: `nano ${g.rel(f)}   ввести текст, Ctrl+O, Enter, Ctrl+X`,
        check: (fs) => sameText(data(fs, f), t),
        need: { test: (r) => is(r, 'nano') && hasPaths(r, f), msg: 'Файл нужно было создать в nano.' },
        apply: (fs) => void fs.writeFile(f, t + '\n'),
      };
    },
  },
  {
    id: 'nano.edit',
    topic: 'nano',
    level: 2,
    make(g) {
      const f = g.someFile((_, n) => !!n.data);
      const t = g.pick(TEXTS);
      return {
        text: `Откройте файл ${q(g.rel(f))} в nano, добавьте в конец строку ${q(t)} и сохраните.`,
        hint: `nano ${g.rel(f)}   Ctrl+O, Enter, Ctrl+X`,
        check: (fs, start) => {
          const before = (data(start, f) ?? '').replace(/\s+$/, '');
          const now = data(fs, f);
          return now !== null && now.startsWith(before) && now.slice(before.length).trim() === t;
        },
        need: { test: (r) => is(r, 'nano') && hasPaths(r, f), msg: 'Файл нужно было изменить в nano.' },
        apply: (fs) => void fs.writeFile(f, t + '\n', { append: true }),
      };
    },
  },
  {
    id: 'vim.create',
    topic: 'vim',
    level: 2,
    make(g) {
      const parent = g.someParent();
      if (parent !== g.home) g.use(parent);
      const f = join(parent, g.fresh(parent, FILE_NAMES));
      const t = g.pick(TEXTS);
      return {
        text: `Создайте в редакторе vim файл ${q(g.rel(f))} со строкой ${q(t)} и сохраните его.`,
        hint: `vim ${g.rel(f)}   i, текст, Esc, :wq`,
        check: (fs) => sameText(data(fs, f), t),
        need: { test: (r) => is(r, ...VIM) && hasPaths(r, f), msg: 'Файл нужно было создать в vim.' },
        apply: (fs) => void fs.writeFile(f, t + '\n'),
      };
    },
  },
  {
    id: 'vim.edit',
    topic: 'vim',
    level: 3,
    make(g) {
      const f = g.someFile((_, n) => !!n.data);
      const t = g.pick(TEXTS);
      return {
        text: `Откройте файл ${q(g.rel(f))} в vim, допишите в конец строку ${q(t)} и выйдите с сохранением.`,
        hint: `vim ${g.rel(f)}   G, o, текст, Esc, :wq`,
        check: (fs, start) => {
          const before = (data(start, f) ?? '').replace(/\s+$/, '');
          const now = data(fs, f);
          return now !== null && now.startsWith(before) && now.slice(before.length).trim() === t;
        },
        need: { test: (r) => is(r, ...VIM) && hasPaths(r, f), msg: 'Файл нужно было изменить в vim.' },
        apply: (fs) => void fs.writeFile(f, t + '\n', { append: true }),
      };
    },
  },

  /* ---------------- rmdir ---------------- */
  {
    id: 'rmdir.one',
    topic: 'rmdir',
    level: 1,
    make(g) {
      const d = g.someEmptyDir();
      return { text: `Удалите пустой каталог ${q(g.rel(d))}.`, hint: `rmdir ${g.rel(d)}`, check: (fs) => !exists(fs, d), apply: (fs) => void fs.detach(d) };
    },
  },
  {
    id: 'rmdir.many',
    topic: 'rmdir',
    level: 2,
    make(g) {
      const a = g.someEmptyDir();
      const b = g.someEmptyDir((d) => d === a || a.startsWith(d + '/') || d.startsWith(a + '/'));
      return {
        text: `Удалите одной командой пустые каталоги ${q(g.rel(a))} и ${q(g.rel(b))}.`,
        hint: `rmdir ${g.rel(a)} ${g.rel(b)}`,
        check: (fs) => !exists(fs, a) && !exists(fs, b),
        need: { test: (r) => r.exit === 0 && hasPaths(r, a, b), msg: 'Оба каталога нужно было удалить одной командой.' },
        apply: (fs) => [a, b].forEach((d) => fs.detach(d)),
      };
    },
  },
  {
    id: 'rmdir.parents',
    topic: 'rmdir',
    level: 3,
    make(g) {
      const a = g.abs(g.fresh(g.home, DIR_NAMES));
      const c = join(join(a, g.fresh(a, SUB_NAMES)), g.pick(SUB_NAMES));
      g.ensureDir(c);
      return {
        text: `Удалите одной командой rmdir цепочку пустых каталогов ${q(g.rel(c))} вместе с ${q(g.rel(dirname(c)))} и ${q(g.rel(a))}.`,
        hint: `rmdir -p ${g.rel(c)}`,
        check: (fs) => !exists(fs, a),
        need: { test: (r) => is(r, 'rmdir') && flag(r, 'p', 'parents'), msg: 'Родительские каталоги удаляет rmdir -p.' },
        apply: (fs) => void fs.detach(a),
      };
    },
  },

  /* ---------------- rm ---------------- */
  {
    id: 'rm.file',
    topic: 'rm',
    level: 1,
    make(g) {
      const f = g.someFile();
      return { text: `Удалите файл ${q(g.rel(f))}.`, hint: `rm ${g.rel(f)}`, check: (fs) => !exists(fs, f), apply: (fs) => void fs.detach(f) };
    },
  },
  {
    id: 'rm.files',
    topic: 'rm',
    level: 1,
    make(g) {
      const a = g.someFile();
      const b = g.someFile((p) => p !== a);
      if (a === b) return null;
      return {
        text: `Удалите одной командой файлы ${q(g.rel(a))} и ${q(g.rel(b))}.`,
        hint: `rm ${g.rel(a)} ${g.rel(b)}`,
        check: (fs) => !exists(fs, a) && !exists(fs, b),
        need: { test: (r) => is(r, 'rm') && hasPaths(r, a, b), msg: 'Оба файла нужно было удалить одной командой rm.' },
        apply: (fs) => [a, b].forEach((f) => fs.detach(f)),
      };
    },
  },
  {
    id: 'rm.dir',
    topic: 'rm',
    level: 1,
    make(g) {
      const d = g.someFullDir();
      return {
        text: `Удалите каталог ${q(g.rel(d))} вместе со всем содержимым.`,
        hint: `rm -r ${g.rel(d)}`,
        check: (fs) => !exists(fs, d),
        apply: (fs) => void fs.detach(d),
      };
    },
  },
  {
    id: 'rm.mask',
    topic: 'rm',
    level: 2,
    make(g) {
      const d = g.someDir();
      const ext = g.pick(['.log', '.tmp', '.bak']);
      const victims = [0, 1, 2].map(() => g.ensureFile(join(d, g.fresh(d, ['old', 'cache', 'copy', 'trash', 'error', 'debug', 'test', 'run']) + ext)));
      const keep = g.files((p) => dirname(p) === d && !p.endsWith(ext));
      const keeper = keep.length ? g.use(keep[0]) : g.ensureFile(join(d, g.fresh(d, FILE_NAMES)), 'keep me\n');
      return {
        text: `В каталоге ${q(g.rel(d))} удалите одной командой все файлы с расширением ${q(ext)}, используя маску ${q('*')}. Остальные файлы должны остаться.`,
        hint: `rm ${g.rel(d) === '~' ? '' : g.rel(d) + '/'}*${ext}`,
        check: (fs) => victims.every((v) => !exists(fs, v)) && fs.list(d).every((n) => !n.endsWith(ext)) && exists(fs, keeper),
        need: { test: (r) => is(r, 'rm') && r.line.includes('*'), msg: 'Нужна одна команда rm с маской *.' },
        apply: (fs) => fs.list(d).filter((n) => n.endsWith(ext)).forEach((n) => fs.detach(join(d, n))),
      };
    },
  },
  {
    id: 'rm.rf',
    topic: 'rm',
    level: 2,
    make(g) {
      const d = g.ensureDir(g.abs(g.fresh(g.home, DIR_NAMES)));
      g.ensureFile(join(d, g.fresh(d, FILE_NAMES)), g.pick(TEXTS) + '\n');
      const locked = g.ensureFile(join(d, g.fresh(d, ['readonly.txt', 'protected.txt', 'locked.txt'])), 'do not edit\n', 0o444);
      return {
        text: `В каталоге ${q(g.rel(d))} есть защищённый от записи файл ${q(basename(locked))}. Удалите каталог со всем содержимым без запросов подтверждения.`,
        hint: `rm -rf ${g.rel(d)}`,
        check: (fs) => !exists(fs, d),
        need: { test: (r) => is(r, 'rm') && (flag(r, 'r', 'recursive') || flag(r, 'R')) && flag(r, 'f', 'force'), msg: 'Без подтверждений удаляет rm -rf.' },
        apply: (fs) => void fs.detach(d),
      };
    },
  },
  {
    id: 'rm.abs',
    topic: 'rm',
    level: 2,
    make(g) {
      const f = g.someFile();
      return {
        text: `Удалите файл ${q(g.rel(f))}, указав к нему полный (абсолютный) путь.`,
        hint: `rm ${f}`,
        check: (fs) => !exists(fs, f),
        need: { test: (r) => is(r, 'rm') && r.args.includes(f), msg: `Полный путь начинается с корня: ${f}` },
        apply: (fs) => void fs.detach(f),
      };
    },
  },

  /* ---------------- shred ---------------- */
  {
    id: 'shred.u',
    topic: 'shred',
    level: 2,
    make(g) {
      const f = g.someFile((_, n) => !!n.data);
      return {
        text: `Удалите файл ${q(g.rel(f))} так, чтобы его содержимое нельзя было восстановить.`,
        hint: `shred -u ${g.rel(f)}`,
        check: (fs) => !exists(fs, f),
        need: { test: (r) => is(r, 'shred') && flag(r, 'u', 'remove') && hasPaths(r, f), msg: 'rm не уничтожает данные. Нужен shred -u.' },
        apply: (fs) => void fs.detach(f),
      };
    },
  },
  {
    id: 'shred.keep',
    topic: 'shred',
    level: 2,
    make(g) {
      const f = g.someFile((_, n) => !!n.data);
      return {
        text: `Перезапишите содержимое файла ${q(g.rel(f))} случайными данными, но сам файл не удаляйте.`,
        hint: `shred ${g.rel(f)}`,
        check: (fs, start) => isFile(fs, f) && data(fs, f) !== data(start, f),
        need: { test: (r) => is(r, 'shred') && !flag(r, 'u', 'remove') && hasPaths(r, f), msg: 'Случайными данными перезаписывает shred без опции -u.' },
        apply: (fs) => void fs.writeFile(f, 'x#9!kQ@2'.repeat(8)),
      };
    },
  },
  {
    id: 'shred.n',
    topic: 'shred',
    level: 3,
    make(g) {
      const f = g.someFile((_, n) => !!n.data);
      const n = g.pick(['5', '7', '10']);
      return {
        text: `Удалите файл ${q(g.rel(f))} без возможности восстановления, перезаписав его ${n} раз.`,
        hint: `shred -u -n ${n} ${g.rel(f)}`,
        check: (fs) => !exists(fs, f),
        need: { test: (r) => is(r, 'shred') && flag(r, 'u', 'remove') && optVal(r, 'n', 'iterations') === n, msg: `Число проходов задаёт -n ${n}, удаление -u.` },
        apply: (fs) => void fs.detach(f),
      };
    },
  },

  /* ---------------- cp ---------------- */
  {
    id: 'cp.toDir',
    topic: 'cp',
    level: 1,
    make(g) {
      const f = g.someFile();
      const d = targetDir(g, basename(f), dirname(f));
      const dst = join(d, basename(f));
      return {
        text: `Скопируйте файл ${q(g.rel(f))} в каталог ${q(g.rel(d))}.`,
        hint: `cp ${g.rel(f)} ${g.rel(d)}/`,
        check: (fs) => isFile(fs, f) && data(fs, dst) === data(fs, f),
        apply: (fs) => copy(fs, f, dst),
      };
    },
  },
  {
    id: 'cp.rename',
    topic: 'cp',
    level: 1,
    make(g) {
      const f = g.someFile();
      const dot = basename(f).lastIndexOf('.');
      const copyName = dot > 0 ? basename(f).slice(0, dot) + '_copy' + basename(f).slice(dot) : basename(f) + '_copy';
      const dst = join(dirname(f), exists(g.fs, join(dirname(f), copyName)) ? g.fresh(dirname(f), FILE_NAMES) : copyName);
      return {
        text: `Сделайте копию файла ${q(g.rel(f))} с именем ${q(basename(dst))} в том же каталоге.`,
        hint: `cp ${g.rel(f)} ${g.rel(dst)}`,
        check: (fs) => isFile(fs, f) && data(fs, dst) === data(fs, f),
        apply: (fs) => copy(fs, f, dst),
      };
    },
  },
  {
    id: 'cp.many',
    topic: 'cp',
    level: 2,
    make(g) {
      const a = g.someFile();
      const b = g.someFile((p) => p !== a && basename(p) !== basename(a));
      if (a === b || basename(a) === basename(b)) return null;
      const d = g.ensureDir(g.abs(g.fresh(g.home, DIR_NAMES)));
      return {
        text: `Скопируйте одной командой файлы ${q(g.rel(a))} и ${q(g.rel(b))} в каталог ${q(g.rel(d))}.`,
        hint: `cp ${g.rel(a)} ${g.rel(b)} ${g.rel(d)}/`,
        check: (fs) => [a, b].every((f) => data(fs, join(d, basename(f))) === data(fs, f)),
        need: { test: (r) => is(r, 'cp', 'rsync') && hasPaths(r, a, b), msg: 'Оба файла нужно было скопировать одной командой cp.' },
        apply: (fs) => [a, b].forEach((f) => copy(fs, f, join(d, basename(f)))),
      };
    },
  },
  {
    id: 'cp.r',
    topic: 'cp',
    level: 2,
    make(g) {
      const src = g.someFullDir();
      const dst = g.abs(g.fresh(g.home, DIR_NAMES));
      return {
        text: `Скопируйте каталог ${q(g.rel(src))} со всем содержимым в новый каталог ${q(g.rel(dst))}.`,
        hint: `cp -r ${g.rel(src)} ${g.rel(dst)}`,
        check: (fs) => isDir(fs, src) && sameTree(fs.get(src), fs.get(dst)),
        apply: (fs) => copy(fs, src, dst),
      };
    },
  },
  {
    id: 'cp.p',
    topic: 'cp',
    level: 3,
    make(g) {
      const f = g.someFile();
      const d = targetDir(g, basename(f), dirname(f));
      const dst = join(d, basename(f));
      return {
        text: `Скопируйте файл ${q(g.rel(f))} в каталог ${q(g.rel(d))}, сохранив права доступа и время изменения.`,
        hint: `cp -p ${g.rel(f)} ${g.rel(d)}/`,
        check: (fs) => {
          const a = fs.get(f);
          const b = fs.get(dst);
          return !!a && !!b && b.t === 'f' && a.data === b.data && a.mtime === b.mtime && a.mode === b.mode;
        },
        apply: (fs) => copy(fs, f, dst, true),
      };
    },
  },
  {
    id: 'cp.rp',
    topic: 'cp',
    level: 3,
    make(g) {
      const src = g.someFullDir();
      const dst = g.abs(g.fresh(g.home, DIR_NAMES));
      return {
        text: `Скопируйте каталог ${q(g.rel(src))} в новый каталог ${q(g.rel(dst))} рекурсивно, сохранив права и время изменения всех файлов.`,
        hint: `cp -rp ${g.rel(src)} ${g.rel(dst)}`,
        check: (fs) => {
          const a = fs.get(src);
          const b = fs.get(dst);
          if (!a || !b || !sameTree(a, b)) return false;
          let ok = true;
          fs.walk(src, (p, n) => {
            const c = fs.get(dst + p.slice(src.length));
            if (n.t === 'f' && (!c || c.mtime !== n.mtime || c.mode !== n.mode)) ok = false;
          });
          return ok;
        },
        apply: (fs) => copy(fs, src, dst, true),
      };
    },
  },

  /* ---------------- rsync ---------------- */
  {
    id: 'rsync.file',
    topic: 'rsync',
    level: 1,
    make(g) {
      const f = g.someFile();
      const d = targetDir(g, basename(f), dirname(f));
      const dst = join(d, basename(f));
      return {
        text: `С помощью rsync скопируйте файл ${q(g.rel(f))} в каталог ${q(g.rel(d))}.`,
        hint: `rsync ${g.rel(f)} ${g.rel(d)}/`,
        check: (fs) => isFile(fs, f) && data(fs, dst) === data(fs, f),
        need: { test: (r) => is(r, 'rsync') && hasPaths(r, f), msg: 'Файл нужно было скопировать командой rsync.' },
        apply: (fs) => copy(fs, f, dst),
      };
    },
  },
  {
    id: 'rsync.r',
    topic: 'rsync',
    level: 2,
    make(g) {
      const src = g.someFullDir();
      const b = targetDir(g, basename(src), src);
      const dst = join(b, basename(src));
      return {
        text: `Командой rsync рекурсивно скопируйте каталог ${q(g.rel(src))} в каталог ${q(g.rel(b))}, чтобы появился ${q(g.rel(dst))}.`,
        hint: `rsync -r ${g.rel(src)} ${g.rel(b)}/`,
        check: (fs) => isDir(fs, src) && sameTree(fs.get(src), fs.get(dst)),
        need: { test: (r) => is(r, 'rsync') && (flag(r, 'r', 'recursive') || flag(r, 'a', 'archive')), msg: 'Каталог копирует rsync с опцией -r (или -a).' },
        apply: (fs) => copy(fs, src, dst),
      };
    },
  },
  {
    id: 'rsync.contents',
    topic: 'rsync',
    level: 2,
    make(g) {
      const src = g.someFullDir();
      const dst = g.abs(g.fresh(g.home, DIR_NAMES));
      return {
        text: `Командой rsync скопируйте содержимое каталога ${q(g.rel(src))} (без самого каталога) в новый каталог ${q(g.rel(dst))}.`,
        hint: `rsync -r ${g.rel(src)}/ ${g.rel(dst)}`,
        check: (fs) => isDir(fs, src) && sameTree(fs.get(src), fs.get(dst)),
        need: { test: (r) => is(r, 'rsync') && (flag(r, 'r', 'recursive') || flag(r, 'a', 'archive')), msg: 'Нужен rsync -r и косая черта в конце источника.' },
        apply: (fs) => copy(fs, src, dst),
      };
    },
  },
  {
    id: 'rsync.a',
    topic: 'rsync',
    level: 2,
    make(g) {
      const src = g.someFullDir();
      const b = targetDir(g, basename(src), src);
      const dst = join(b, basename(src));
      return {
        text: `Командой rsync в режиме архива скопируйте каталог ${q(g.rel(src))} в каталог ${q(g.rel(b))} с сохранением прав и времени файлов.`,
        hint: `rsync -a ${g.rel(src)} ${g.rel(b)}/`,
        check: (fs) => isDir(fs, src) && sameTree(fs.get(src), fs.get(dst), true),
        need: { test: (r) => is(r, 'rsync') && flag(r, 'a', 'archive'), msg: 'Режим архива включает опция -a.' },
        apply: (fs) => copy(fs, src, dst, true),
      };
    },
  },
  {
    id: 'rsync.az',
    topic: 'rsync',
    level: 3,
    make(g) {
      const src = g.someFullDir();
      const b = targetDir(g, basename(src), src);
      const dst = join(b, basename(src));
      return {
        text: `Командой rsync скопируйте каталог ${q(g.rel(src))} в каталог ${q(g.rel(b))} в режиме архива и со сжатием данных при передаче.`,
        hint: `rsync -az ${g.rel(src)} ${g.rel(b)}/`,
        check: (fs) => isDir(fs, src) && sameTree(fs.get(src), fs.get(dst), true),
        need: { test: (r) => is(r, 'rsync') && flag(r, 'a', 'archive') && flag(r, 'z', 'compress'), msg: 'Архив задаёт -a, сжатие -z.' },
        apply: (fs) => copy(fs, src, dst, true),
      };
    },
  },
  {
    id: 'rsync.v',
    topic: 'rsync',
    level: 3,
    make(g) {
      const src = g.someFullDir();
      const dst = g.abs(g.fresh(g.home, DIR_NAMES));
      return {
        text: `Командой rsync скопируйте содержимое каталога ${q(g.rel(src))} в новый каталог ${q(g.rel(dst))} рекурсивно и с выводом списка копируемых файлов.`,
        hint: `rsync -rv ${g.rel(src)}/ ${g.rel(dst)}`,
        check: (fs) => isDir(fs, src) && sameTree(fs.get(src), fs.get(dst)),
        need: { test: (r) => is(r, 'rsync') && flag(r, 'v', 'verbose') && (flag(r, 'r', 'recursive') || flag(r, 'a', 'archive')), msg: 'Список файлов выводит опция -v.' },
        apply: (fs) => copy(fs, src, dst),
      };
    },
  },

  /* ---------------- mv (дополнительно) ---------------- */
  {
    id: 'mv.rename',
    topic: 'mv',
    level: 1,
    make(g) {
      const f = g.someFile();
      const dst = join(dirname(f), g.fresh(dirname(f), FILE_NAMES));
      return {
        text: `Переименуйте файл ${q(g.rel(f))} в ${q(basename(dst))} (каталог тот же).`,
        hint: `mv ${g.rel(f)} ${g.rel(dst)}`,
        check: (fs, start) => !exists(fs, f) && isFile(fs, dst) && data(fs, dst) === data(start, f),
        apply: (fs) => {
          const n = fs.get(f);
          if (n && !fs.detach(f)) fs.put(dst, n);
        },
      };
    },
  },
  {
    id: 'mv.move',
    topic: 'mv',
    level: 1,
    make(g) {
      const f = g.someFile();
      const d = targetDir(g, basename(f), dirname(f));
      const dst = join(d, basename(f));
      return {
        text: `Переместите файл ${q(g.rel(f))} в каталог ${q(g.rel(d))}.`,
        hint: `mv ${g.rel(f)} ${g.rel(d)}/`,
        check: (fs, start) => !exists(fs, f) && data(fs, dst) === data(start, f),
        apply: (fs) => {
          const n = fs.get(f);
          if (n && !fs.detach(f)) fs.put(dst, n);
        },
      };
    },
  },
  {
    id: 'mv.dir',
    topic: 'mv',
    level: 2,
    make(g) {
      const src = g.someFullDir();
      const d = targetDir(g, basename(src), src);
      const dst = join(d, basename(src));
      return {
        text: `Переместите каталог ${q(g.rel(src))} внутрь каталога ${q(g.rel(d))}.`,
        hint: `mv ${g.rel(src)} ${g.rel(d)}/`,
        check: (fs, start) => !exists(fs, src) && sameTree(start.get(src), fs.get(dst)),
        apply: (fs) => {
          const n = fs.get(src);
          if (n && !fs.detach(src)) fs.put(dst, n);
        },
      };
    },
  },

  /* ---------------- chmod (дополнительно) ---------------- */
  {
    id: 'chmod.num',
    topic: 'chmod',
    level: 2,
    make(g) {
      const f = g.someFile();
      const mode = g.pick(['600', '640', '700', '755', '664']);
      return {
        text: `Установите файлу ${q(g.rel(f))} права ${q(mode)} в числовой записи.`,
        hint: `chmod ${mode} ${g.rel(f)}`,
        check: (fs) => isFile(fs, f) && fs.get(f)!.mode === parseInt(mode, 8),
        apply: (fs) => void fs.chmod(f, parseInt(mode, 8)),
      };
    },
  },
  {
    id: 'chmod.x',
    topic: 'chmod',
    level: 2,
    make(g) {
      const parent = g.someParent();
      if (parent !== g.home) g.use(parent);
      const f = g.ensureFile(join(parent, g.fresh(parent, ['run.sh', 'build.sh', 'start.sh', 'backup.sh'])), '#!/bin/bash\necho "Hello"\n');
      return {
        text: `Сделайте файл ${q(g.rel(f))} исполняемым для владельца.`,
        hint: `chmod u+x ${g.rel(f)}`,
        check: (fs) => isFile(fs, f) && (fs.get(f)!.mode & 0o100) !== 0,
        apply: (fs) => void fs.chmod(f, (fs.get(f)?.mode ?? 0o644) | 0o100),
      };
    },
  },
  {
    id: 'chmod.ro',
    topic: 'chmod',
    level: 3,
    make(g) {
      const f = g.someFile();
      return {
        text: `Запретите запись в файл ${q(g.rel(f))} для всех, оставив право чтения.`,
        hint: `chmod a-w ${g.rel(f)}`,
        check: (fs) => isFile(fs, f) && (fs.get(f)!.mode & 0o222) === 0 && (fs.get(f)!.mode & 0o400) !== 0,
        apply: (fs) => void fs.chmod(f, (fs.get(f)?.mode ?? 0o644) & ~0o222),
      };
    },
  },

  /* ---------------- grep, find, head, tail, wc (дополнительно) ---------------- */
  {
    id: 'grep.word',
    topic: 'grep',
    level: 2,
    make(g) {
      const f = logFile(g);
      const w = g.pick(['ERROR', 'INFO', 'WARNING']);
      return {
        text: `Выведите строки файла ${q(g.rel(f))}, в которых встречается слово ${q(w)}.`,
        hint: `grep ${w} ${g.rel(f)}`,
        need: { test: (r) => is(r, 'grep') && hasPaths(r, f) && r.args.some((a) => a.includes(w)) && !flag(r, 'c') && !flag(r, 'v'), msg: 'Строки по шаблону находит grep.' },
        apply: () => {},
      };
    },
  },
  {
    id: 'grep.count',
    topic: 'grep',
    level: 3,
    make(g) {
      const f = logFile(g);
      const w = g.pick(['ERROR', 'INFO']);
      return {
        text: `Командой grep выведите только количество строк файла ${q(g.rel(f))}, содержащих ${q(w)}.`,
        hint: `grep -c ${w} ${g.rel(f)}`,
        need: { test: (r) => is(r, 'grep') && flag(r, 'c', 'count') && hasPaths(r, f), msg: 'Количество строк выводит grep -c.' },
        apply: () => {},
      };
    },
  },
  {
    id: 'grep.r',
    topic: 'grep',
    level: 3,
    make(g) {
      const d = g.ensureDir(g.abs(g.fresh(g.home, DIR_NAMES)));
      g.ensureFile(join(d, 'a.txt'), 'TODO buy milk\nnothing here\n');
      g.ensureFile(join(d, g.pick(SUB_NAMES) + '/b.txt'), 'done\nTODO call teacher\n');
      return {
        text: `Найдите командой grep все строки со словом ${q('TODO')} во всех файлах каталога ${q(g.rel(d))}, включая подкаталоги.`,
        hint: `grep -r TODO ${g.rel(d)}`,
        need: { test: (r) => is(r, 'grep') && (flag(r, 'r', 'recursive') || flag(r, 'R')) && hasPaths(r, d), msg: 'Поиск по подкаталогам включает grep -r.' },
        apply: () => {},
      };
    },
  },
  {
    id: 'find.name',
    topic: 'find',
    level: 2,
    make(g) {
      const d = g.someFullDir();
      const ext = g.pick(['.txt', '.csv', '.md']);
      g.ensureFile(join(d, g.fresh(d, ['one', 'two', 'three']) + ext), 'x\n');
      return {
        text: `Найдите командой find все файлы с расширением ${q(ext)} в каталоге ${q(g.rel(d))}.`,
        hint: `find ${g.rel(d)} -name "*${ext}"`,
        need: { test: (r) => is(r, 'find') && hasPaths(r, d) && r.args.some((a) => a === '-name' || a === '-iname') && r.args.some((a) => a.includes('*' + ext)), msg: 'Нужен find с -name "*расширение" (маска в кавычках).' },
        apply: () => {},
      };
    },
  },
  {
    id: 'find.type',
    topic: 'find',
    level: 2,
    make(g) {
      const d = g.ensureDir(g.abs(g.fresh(g.home, DIR_NAMES)));
      g.ensureDir(join(d, g.pick(SUB_NAMES)));
      g.ensureFile(join(d, g.pick(FILE_NAMES)), 'x\n');
      return {
        text: `Выведите командой find только каталоги внутри ${q(g.rel(d))} (файлы показывать не нужно).`,
        hint: `find ${g.rel(d)} -type d`,
        need: { test: (r) => is(r, 'find') && hasPaths(r, d) && r.args.join(' ').includes('-type d'), msg: 'Каталоги отбирает find -type d.' },
        apply: () => {},
      };
    },
  },
  {
    id: 'head.n',
    topic: 'head',
    level: 1,
    make(g) {
      const f = logFile(g);
      const n = g.pick(['2', '3', '4']);
      return {
        text: `Выведите первые ${n} строки файла ${q(g.rel(f))}.`,
        hint: `head -n ${n} ${g.rel(f)}`,
        need: { test: (r) => is(r, 'head') && hasPaths(r, f) && (optVal(r, 'n', 'lines') === n || r.args.includes('-' + n)), msg: `Первые строки выводит head -n ${n}.` },
        apply: () => {},
      };
    },
  },
  {
    id: 'tail.n',
    topic: 'tail',
    level: 1,
    make(g) {
      const f = logFile(g);
      const n = g.pick(['2', '3']);
      return {
        text: `Выведите последние ${n} строки файла ${q(g.rel(f))}.`,
        hint: `tail -n ${n} ${g.rel(f)}`,
        need: { test: (r) => is(r, 'tail') && hasPaths(r, f) && (optVal(r, 'n', 'lines') === n || r.args.includes('-' + n)), msg: `Последние строки выводит tail -n ${n}.` },
        apply: () => {},
      };
    },
  },
  {
    id: 'wc.l',
    topic: 'wc',
    level: 2,
    make(g) {
      const f = logFile(g);
      return {
        text: `Посчитайте количество строк в файле ${q(g.rel(f))}.`,
        hint: `wc -l ${g.rel(f)}`,
        need: { test: (r) => is(r, 'wc') && flag(r, 'l', 'lines') && hasPaths(r, f), msg: 'Строки считает wc -l.' },
        apply: () => {},
      };
    },
  },
];

/** Темы зачёта в порядке методички, затем дополнительные. */
export const TOPICS = ['mkdir', 'touch', 'echo', 'cat', 'nano', 'vim', 'rmdir', 'rm', 'shred', 'cp', 'rsync', 'mv', 'chmod', 'grep', 'find', 'head', 'tail', 'wc'];
