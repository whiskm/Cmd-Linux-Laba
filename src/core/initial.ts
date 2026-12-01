import { dirNode, fileNode, VFS, type FNode } from './fs';

export const DEFAULT_USER = 'student';
export const DEFAULT_HOST = 'linux';

export const homeOf = (user: string) => `/home/${user}`;

const NOTES = `Лабораторная работа: команды Linux
1. Создание каталогов: mkdir
2. Создание файлов: touch, echo, cat, nano, vim
3. Удаление: rmdir, rm, shred
4. Копирование: cp, rsync
`;

const REPORT = `Отчёт по лабораторной работе
Студент: ____________
Группа: ____________
`;

const LOG = `2026-11-30 10:00:01 INFO system started
2026-11-30 10:00:05 WARNING disk almost full
2026-11-30 10:01:12 ERROR cannot open file data.csv
2026-11-30 10:02:40 INFO user student logged in
2026-11-30 10:05:00 ERROR connection lost
`;

const CSV = `name,group,score
Ivanov,IVT-21,87
Petrova,IVT-21,93
Sidorov,IVT-22,71
`;

/** Фиксированное время создания начальных файлов, чтобы `ls -l` выглядел правдоподобно. */
const T0 = Date.UTC(2026, 8, 1, 9, 0);

function d(kids: Record<string, FNode>, mode = 0o755, owner?: string): FNode {
  const n = dirNode(mode, T0, owner);
  n.kids = kids;
  return n;
}
const f = (data: string, mode = 0o644, owner?: string) => fileNode(data, mode, T0, owner);

function system(user: string, host: string, home: FNode): FNode {
  return d(
    {
      bin: d({ bash: f('ELF', 0o755, 'root'), ls: f('ELF', 0o755, 'root') }, 0o755, 'root'),
      etc: d({ hostname: f(host + '\n', 0o644, 'root'), passwd: f(`root:x:0:0:root:/root:/bin/bash\n${user}:x:1000:1000::/home/${user}:/bin/bash\n`, 0o644, 'root') }, 0o755, 'root'),
      home: d({ [user]: home }, 0o755, 'root'),
      root: d({}, 0o700, 'root'),
      tmp: d({}, 0o1777, 'root'),
      usr: d({ bin: d({}, 0o755, 'root'), share: d({}, 0o755, 'root') }, 0o755, 'root'),
      var: d({ log: d({}, 0o755, 'root') }, 0o755, 'root'),
    },
    0o755,
    'root',
  );
}

/** Начальная ФС для свободной практики. */
export function practiceFS(user = DEFAULT_USER, host = DEFAULT_HOST): VFS {
  const home = d({
    Documents: d({ 'notes.txt': f(NOTES), 'report.txt': f(REPORT) }),
    Downloads: d({ 'data.csv': f(CSV) }),
    Pictures: d({ 'cat.jpg': f('JPEG image data\n') }),
    lab: d({}),
    'system.log': f(LOG),
  });
  return new VFS(system(user, host, home));
}

/** Начальная ФС для зачёта. Набор файлов фиксирован, чтобы вариант по коду совпадал на всех устройствах. */
export function examFS(user = DEFAULT_USER, host = DEFAULT_HOST): VFS {
  const home = d({
    Documents: d({ 'notes.txt': f(NOTES), 'report.txt': f(REPORT) }),
    Downloads: d({ 'data.csv': f(CSV), 'system.log': f(LOG) }),
    Pictures: d({ 'cat.jpg': f('JPEG image data\n'), 'dog.jpg': f('JPEG image data\n') }),
  });
  return new VFS(system(user, host, home));
}
