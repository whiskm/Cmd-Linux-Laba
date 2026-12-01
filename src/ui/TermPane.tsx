import { useEffect, useRef, useState } from 'preact/hooks';
import type { FNode } from '../core/fs';
import { tildify } from '../core/path';
import type { EditorRequest, Shell } from '../core/shell';
import { settings, useStore } from '../store';
import { TermController } from '../term/controller';
import { SCHEMES } from '../term/themes';
import { Editor } from './Editor';
import { beep } from './sound';

interface Props {
  shell: Shell;
  showTree: boolean;
  /** Вызывается один раз, когда терминал создан. */
  onReady?: (c: TermController) => void;
  /** Сообщение при первом запуске. */
  greeting?: string;
  /** Вызывается после каждой команды. */
  afterCommand?: () => void;
  class?: string;
}

/** Окно терминала с деревом файлов, экранной панелью клавиш и редакторами nano и vim. */
export function TermPane({ shell, showTree, onReady, greeting, afterCommand, class: cls }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const ctrl = useRef<TermController | null>(null);
  const after = useRef(afterCommand);
  after.current = afterCommand;
  const s = useStore(settings);
  const [editor, setEditor] = useState<{ req: EditorRequest; done: () => void } | null>(null);
  const [, setTick] = useState(0);

  useEffect(() => {
    const c = new TermController(host.current!, { fontSize: s.fontSize, theme: SCHEMES[s.termScheme].theme });
    ctrl.current = c;
    c.onEditor = (req) => new Promise<void>((done) => setEditor({ req, done }));
    c.onBeep = () => settings.get().beep && beep();
    c.afterCommand = () => {
      if (settings.get().beep && shell.lastExit !== 0) beep();
      setTick((t) => t + 1);
      after.current?.();
    };
    shell.io = c;
    if (greeting) c.write(greeting);
    onReady?.(c);
    void c.run(shell);
    const unsub = shell.fs.subscribe(() => setTick((t) => t + 1));
    return () => {
      unsub();
      c.dispose();
    };
    // Терминал создаётся один раз на оболочку.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shell]);

  useEffect(() => {
    ctrl.current?.setOptions({ fontSize: s.fontSize, theme: SCHEMES[s.termScheme].theme });
  }, [s.fontSize, s.termScheme]);

  useEffect(() => {
    requestAnimationFrame(() => ctrl.current?.refit());
  }, [showTree, s.keyBar]);

  const closeEditor = () => {
    // Фокус возвращается в терминал сразу: следующие клавиши относятся уже к нему.
    ctrl.current?.focus();
    editor?.done();
    setEditor(null);
  };

  const bg = SCHEMES[s.termScheme].theme.background;
  return (
    <div class={`term-pane ${showTree ? 'with-tree' : ''} ${cls ?? ''}`}>
      <div class="term-window" style={{ '--term-bg': bg } as Record<string, string>}>
        <div class="term-title" onClick={() => ctrl.current?.focus()}>
          <span>
            {shell.user}@{shell.host}: {tildify(shell.cwd, shell.home)}
          </span>
        </div>
        <div class="term-host" ref={host} />
        {editor && (
          <div class="editor-layer">
            <Editor req={editor.req} onClose={closeEditor} />
          </div>
        )}
      </div>
      {showTree && <FsTree shell={shell} />}
      <KeyBar onKey={(k) => ctrl.current?.sendKey(k)} forced={s.keyBar} />
    </div>
  );
}

function FsTree({ shell }: { shell: Shell }) {
  const root = shell.fs.get(shell.home);
  const [showHidden, setShowHidden] = useState(false);
  if (!root) return <aside class="fs-tree">Домашний каталог удалён.</aside>;
  const render = (n: FNode, path: string, name: string): preact.JSX.Element => {
    const kids = n.t === 'd' ? Object.keys(n.kids!).sort().filter((k) => showHidden || !k.startsWith('.')) : [];
    const here = shell.cwd === path;
    return (
      <li key={path} class={n.t === 'd' ? 'is-dir' : 'is-file'}>
        <span class={`fs-name ${here ? 'is-cwd' : ''}`} title={here ? 'Текущий каталог' : undefined}>
          {name}
          {n.t === 'd' ? '/' : ''}
          {(n.mode & 0o222) === 0 && n.t === 'f' ? <em class="fs-flag"> только чтение</em> : null}
        </span>
        {kids.length > 0 && <ul>{kids.map((k) => render(n.kids![k], path + '/' + k, k))}</ul>}
      </li>
    );
  };
  return (
    <aside class="fs-tree" aria-label="Дерево домашнего каталога">
      <div class="fs-head">
        <span>Файлы</span>
        <label>
          <input type="checkbox" checked={showHidden} onChange={(e) => setShowHidden((e.target as HTMLInputElement).checked)} /> скрытые
        </label>
      </div>
      <ul class="fs-root">{render(root, shell.home, '~')}</ul>
    </aside>
  );
}

const KEYS: [string, string][] = [
  ['Tab', '\t'],
  ['↑', '\x1b[A'],
  ['↓', '\x1b[B'],
  ['←', '\x1b[D'],
  ['→', '\x1b[C'],
  ['Ctrl+C', '\x03'],
  ['Ctrl+D', '\x04'],
  ['Ctrl+L', '\x0c'],
  ['-', '-'],
  ['/', '/'],
  ['~', '~'],
  ['*', '*'],
  ['>', '>'],
  ['|', '|'],
];

function KeyBar({ onKey, forced }: { onKey: (k: string) => void; forced: boolean }) {
  return (
    <div class={`keybar ${forced ? 'is-forced' : ''}`} role="toolbar" aria-label="Клавиши терминала">
      {KEYS.map(([label, data]) => (
        <button type="button" key={label} onMouseDown={(e) => e.preventDefault()} onClick={() => onKey(data)}>
          {label}
        </button>
      ))}
    </div>
  );
}
