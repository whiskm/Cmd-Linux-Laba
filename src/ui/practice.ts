import { buildRegistry } from '../core/commands';
import { cloneNode, VFS } from '../core/fs';
import { homeOf, practiceFS } from '../core/initial';
import { Shell, type ShellIO } from '../core/shell';
import { manText } from '../docs/content';
import { addPractice, commandEnabled, settings, storage } from '../store';

const nullIO: ShellIO = {
  write: () => {},
  clear: () => {},
  readLine: async () => null,
  readStdin: async () => 'eof',
  openEditor: async () => {},
  cols: () => 80,
};

function loadFS(user: string, host: string): VFS {
  const raw = storage.get('cll.fs');
  if (raw) {
    try {
      const fs = VFS.fromJSON(raw);
      if (fs.get('/')?.t === 'd') return fs;
    } catch {
      /* повреждённое сохранение: начинаем заново */
    }
  }
  return practiceFS(user, host);
}

function parseJSON<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** Переносит домашний каталог, если в настройках сменили имя пользователя. */
export function moveHome(sh: Shell, user: string) {
  const fs = sh.fs;
  const to = homeOf(user);
  if (sh.user === user) return;
  const from = sh.home;
  const node = fs.get(from);
  const homes = fs.get('/home');
  if (node && homes?.t === 'd' && !fs.exists(to)) {
    delete homes.kids![from.split('/').pop()!];
    homes.kids![user] = node;
    fs.touched();
  } else if (!fs.exists(to) && homes?.t === 'd') {
    homes.kids![user] = cloneNode(practiceFS(user).get(to)!);
    fs.touched();
  }
  if (sh.cwd === from || sh.cwd.startsWith(from + '/')) sh.cwd = to + sh.cwd.slice(from.length);
  if (sh.oldpwd?.startsWith(from)) sh.oldpwd = null;
  sh.user = user;
}

let shell: Shell | null = null;
let saveTimer: number | undefined;

export function save() {
  if (!shell) return;
  clearTimeout(saveTimer);
  const sh = shell;
  saveTimer = window.setTimeout(() => {
    storage.set('cll.fs', sh.fs.toJSON());
    storage.set('cll.history', JSON.stringify(sh.history.slice(-300)));
    storage.set('cll.cwd', JSON.stringify(sh.cwd));
  }, 300);
}

/** Оболочка свободной практики. Одна на всё приложение, переживает переключение вкладок. */
export function practiceShell(): Shell {
  if (shell) return shell;
  const s = settings.get();
  const fs = loadFS(s.user, s.host);
  const sh = new Shell({ fs, user: s.user, host: s.host, commands: buildRegistry(), io: nullIO, enabled: commandEnabled });
  // Сохранение могло быть сделано под другим именем пользователя.
  const homes = fs.get('/home');
  if (!fs.exists(sh.home) && homes?.t === 'd') {
    const other = Object.keys(homes.kids!).find((k) => homes.kids![k].t === 'd');
    if (other) {
      sh.user = other;
      moveHome(sh, s.user);
    } else moveHome(sh, s.user);
  }
  sh.history = parseJSON<string[]>(storage.get('cll.history'), []);
  const cwd = parseJSON<string>(storage.get('cll.cwd'), sh.home);
  sh.cwd = fs.isDir(cwd) ? cwd : fs.isDir(sh.home) ? sh.home : '/';
  sh.manual = manText;
  sh.onReset = () => {
    const cur = settings.get();
    sh.fs.replaceWith(practiceFS(cur.user, cur.host));
    sh.cwd = sh.home;
    sh.oldpwd = null;
  };
  sh.onExec = (recs) => {
    for (const r of recs) if (r.name) addPractice(r.name, r.exit === 0);
    save();
  };
  settings.subscribe((n) => {
    if (n.user !== sh.user) {
      moveHome(sh, n.user);
      save();
    }
    sh.host = n.host;
  });
  shell = sh;
  return sh;
}
