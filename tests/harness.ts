import { buildRegistry } from '../src/core/commands';
import { practiceFS } from '../src/core/initial';
import { Shell, type EditorRequest, type ShellIO } from '../src/core/shell';

/** Оболочка с поддельным терминалом: вывод копится в строку, ответы на вопросы берутся из очереди. */
export function makeShell(opts: { answers?: string[]; stdin?: string[]; editor?: (r: EditorRequest) => void } = {}) {
  const answers = [...(opts.answers ?? [])];
  let out = '';
  const io: ShellIO = {
    write: (s) => (out += s),
    clear: () => (out = ''),
    readLine: async (p) => {
      out += p;
      return answers.shift() ?? null;
    },
    readStdin: async (onLine) => {
      for (const l of opts.stdin ?? []) onLine(l);
      return 'eof';
    },
    openEditor: async (r) => opts.editor?.(r),
    cols: () => 80,
  };
  let t = Date.UTC(2026, 11, 1, 12, 0);
  const fs = practiceFS();
  fs.now = () => (t += 1000);
  const sh = new Shell({ fs, user: 'student', host: 'linux', commands: buildRegistry(), io });
  const run = async (line: string) => {
    out = '';
    await sh.execute(line);
    return out;
  };
  return { sh, fs, run, home: '/home/student' };
}
