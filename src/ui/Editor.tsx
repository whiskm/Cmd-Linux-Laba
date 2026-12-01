import { useEffect, useRef, useState } from 'preact/hooks';
import type { EditorRequest } from '../core/shell';

interface Props {
  req: EditorRequest;
  onClose: () => void;
}

const lineCount = (s: string) => (s ? s.replace(/\n$/, '').split('\n').length : 0);
const byteCount = (s: string) => new TextEncoder().encode(s && !s.endsWith('\n') ? s + '\n' : s).length;

/**
 * Состояние, которое обработчики клавиш читают сразу, до перерисовки.
 * При быстром наборе следующая клавиша приходит раньше, чем Preact обновит компонент.
 */
function useSynced<T>(init: T): [T, (v: T) => void, { current: T }] {
  const [v, setV] = useState(init);
  const ref = useRef(init);
  const set = (x: T) => {
    ref.current = x;
    setV(x);
  };
  return [v, set, ref];
}

export function Editor({ req, onClose }: Props) {
  return req.kind === 'nano' ? <Nano req={req} onClose={onClose} /> : <Vim req={req} onClose={onClose} />;
}

/* ---------------- nano ---------------- */

type NanoPrompt = null | { kind: 'name'; then: 'stay' | 'exit' } | { kind: 'save?' };

function Nano({ req, onClose }: Props) {
  const [text, setText] = useState(req.content.replace(/\n$/, ''));
  const [name, setName, nameRef] = useSynced(req.display);
  const [modified, setModified, modifiedRef] = useSynced(false);
  const [status, setStatus] = useState(req.isNew && req.display ? '[ New File ]' : req.display ? `[ Read ${lineCount(req.content)} lines ]` : '');
  const [prompt, setPrompt, promptRef] = useSynced<NanoPrompt>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const nameEl = useRef<HTMLInputElement>(null);

  useEffect(() => area.current?.focus(), []);

  const closePrompt = (msg?: string) => {
    setPrompt(null);
    if (msg !== undefined) setStatus(msg);
    area.current?.focus();
  };

  const write = (target: string, then: 'stay' | 'exit') => {
    const content = area.current?.value ?? text;
    const err = req.save(content, target !== req.display || !req.path ? target : undefined);
    if (err) return closePrompt(`[ Error writing ${target}: ${err} ]`);
    setName(target);
    setModified(false);
    const n = lineCount(content);
    closePrompt(`[ Wrote ${n} line${n === 1 ? '' : 's'} ]`);
    if (then === 'exit') onClose();
  };

  const askName = (then: 'stay' | 'exit') => {
    setPrompt({ kind: 'name', then });
    // Поле имени существует всегда, поэтому фокус переходит сразу и следующая клавиша (Enter) попадает в него.
    if (nameEl.current) {
      nameEl.current.value = nameRef.current;
      nameEl.current.focus();
    }
  };

  const exit = () => {
    if (modifiedRef.current) setPrompt({ kind: 'save?' });
    else onClose();
  };

  const cutLine = () => {
    const el = area.current!;
    const v = el.value;
    const pos = el.selectionStart;
    const start = v.lastIndexOf('\n', pos - 1) + 1;
    let end = v.indexOf('\n', pos);
    end = end < 0 ? v.length : end + 1;
    const next = v.slice(0, start) + v.slice(end);
    el.value = next;
    el.setSelectionRange(start, start);
    setText(next);
    setModified(true);
  };

  const onKey = (e: KeyboardEvent) => {
    const p = promptRef.current;
    if (!area.current || (p?.kind === 'name' && e.target === nameEl.current)) return;
    const k = e.key.toLowerCase();
    if (p?.kind === 'save?') {
      e.preventDefault();
      if (k === 'y' || k === 'н') askName('exit');
      else if (k === 'n' || k === 'т') onClose();
      else if ((e.ctrlKey && k === 'c') || k === 'escape') closePrompt();
      return;
    }
    if (!e.ctrlKey) return;
    if (k === 'o' || k === 'щ') {
      e.preventDefault();
      askName('stay');
    } else if (k === 's' || k === 'ы') {
      e.preventDefault();
      if (nameRef.current) write(nameRef.current, 'stay');
      else askName('stay');
    } else if (k === 'x' || k === 'ч') {
      e.preventDefault();
      exit();
    } else if (k === 'k' || k === 'л') {
      e.preventDefault();
      cutLine();
    } else if (k === 'g' || k === 'п') {
      e.preventDefault();
      setStatus('Ctrl+O записать, Enter подтвердить имя, Ctrl+X выйти, Ctrl+K вырезать строку');
    }
  };

  const onNameKey = (e: KeyboardEvent) => {
    const p = promptRef.current;
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      const n = (e.target as HTMLInputElement).value.trim();
      if (!n) return closePrompt('[ Cancelled ]');
      if (p?.kind === 'name') write(n, p.then);
    } else if (e.key === 'Escape' || (e.ctrlKey && e.key.toLowerCase() === 'c')) {
      e.preventDefault();
      closePrompt('[ Cancelled ]');
    }
  };

  return (
    <div class="editor nano" role="dialog" aria-label="Редактор nano" onKeyDown={onKey}>
      <div class="editor-top">
        <span>GNU nano 7.2</span>
        <span class="editor-file">{name || 'New Buffer'}</span>
        <span>{modified ? 'Modified' : ''}</span>
      </div>
      <textarea
        ref={area}
        class="editor-area"
        spellcheck={false}
        autocapitalize="off"
        autocomplete="off"
        aria-label="Текст файла"
        value={text}
        onInput={(e) => {
          setText((e.target as HTMLTextAreaElement).value);
          setModified(true);
          setStatus('');
        }}
      />
      <div class="editor-status">
        <label class={`editor-prompt ${prompt?.kind === 'name' ? '' : 'is-idle'}`}>
          File Name to Write:{' '}
          <input ref={nameEl} onKeyDown={onNameKey} spellcheck={false} autocapitalize="off" aria-label="Имя файла" tabIndex={prompt?.kind === 'name' ? 0 : -1} />
        </label>
        {prompt?.kind === 'save?' && <span class="editor-ask">Save modified buffer? Y Yes, N No, Ctrl+C Cancel</span>}
        {!prompt && <span>{status}</span>}
      </div>
      <div class="editor-keys">
        {prompt?.kind === 'save?' ? (
          <>
            <button type="button" onClick={() => askName('exit')}>
              Y Да
            </button>
            <button type="button" onClick={onClose}>
              N Нет
            </button>
            <button type="button" onClick={() => closePrompt()}>
              ^C Отмена
            </button>
          </>
        ) : prompt?.kind === 'name' ? (
          <>
            <button type="button" onClick={() => nameEl.current && promptRef.current?.kind === 'name' && write(nameEl.current.value.trim() || nameRef.current, promptRef.current.then)}>
              Enter Подтвердить
            </button>
            <button type="button" onClick={() => closePrompt('[ Cancelled ]')}>
              ^C Отмена
            </button>
          </>
        ) : (
          <>
            <button type="button" onClick={() => askName('stay')}>
              <kbd>^O</kbd> Записать
            </button>
            <button type="button" onClick={exit}>
              <kbd>^X</kbd> Выход
            </button>
            <button type="button" onClick={cutLine}>
              <kbd>^K</kbd> Вырезать строку
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/* ---------------- vim ---------------- */

type VimMode = 'normal' | 'insert' | 'command';

function Vim({ req, onClose }: Props) {
  const [text, setText] = useState(req.content.replace(/\n$/, ''));
  const [name, setName, nameRef] = useSynced(req.display);
  const [mode, setMode, modeRef] = useSynced<VimMode>('normal');
  const [modified, setModified, modifiedRef] = useSynced(false);
  const [status, setStatus] = useState(req.display ? (req.isNew ? `"${req.display}" [New]` : `"${req.display}" ${lineCount(req.content)}L, ${byteCount(req.content)}B`) : '');
  const [error, setError] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const cmdEl = useRef<HTMLInputElement>(null);
  const pendingKey = useRef('');
  const undo = useRef<string[]>([]);

  useEffect(() => area.current?.focus(), []);

  const say = (msg: string, isErr = false) => {
    setStatus(msg);
    setError(isErr);
  };

  const caret = (pos: number) => {
    const el = area.current!;
    el.setSelectionRange(pos, pos);
  };

  const toInsert = (at: number) => {
    const el = area.current!;
    el.readOnly = false;
    setMode('insert');
    say('-- INSERT --');
    caret(at);
    el.focus();
  };

  const toNormal = () => {
    const el = area.current!;
    el.readOnly = true;
    setMode('normal');
    say('');
    el.focus();
  };

  const change = (next: string, at: number) => {
    const el = area.current!;
    undo.current.push(el.value);
    el.value = next;
    setText(next);
    setModified(true);
    caret(at);
  };

  const run = (raw: string) => {
    const c = raw.trim();
    if (cmdEl.current) cmdEl.current.value = '';
    toNormal();
    if (!c) return;
    const m = /^(w|wq|x|q|wq!|w!|q!|x!)(?:\s+(.+))?$/.exec(c);
    if (!m) return say(`E492: Not an editor command: ${c}`, true);
    const [, op, arg] = m;
    const content = area.current?.value ?? text;
    const wantsWrite = op.startsWith('w') || op.startsWith('x');
    const wantsQuit = op.includes('q') || op.startsWith('x');
    if (wantsWrite && (modifiedRef.current || op.startsWith('w') || arg)) {
      const target = arg ?? nameRef.current;
      if (!target) return say('E32: No file name', true);
      const err = req.save(content, arg || !req.path ? target : undefined);
      if (err) return say(`"${target}" E212: Can't open file for writing`, true);
      setName(target);
      setModified(false);
      say(`"${target}" ${req.isNew ? '[New] ' : ''}${lineCount(content)}L, ${byteCount(content)}B written`);
    } else if (op === 'q' && modifiedRef.current) {
      return say('E37: No write since last change (add ! to override)', true);
    }
    if (wantsQuit) onClose();
  };

  const onKey = (e: KeyboardEvent) => {
    const el = area.current;
    // После :wq редактор уже закрыт, а событие Enter ещё всплывает.
    if (!el || !cmdEl.current || e.target === cmdEl.current) return;
    const m = modeRef.current;
    if (m === 'insert') {
      if (e.key === 'Escape' || (e.ctrlKey && e.key === '[')) {
        e.preventDefault();
        toNormal();
        const { start } = bounds(el.value, el.selectionStart);
        caret(Math.max(el.selectionStart - 1, start));
      }
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown', 'Tab', 'Shift'].includes(k)) return;
    e.preventDefault();
    const v = el.value;
    const pos = el.selectionStart;
    const { start, end } = bounds(v, pos);
    const prev = pendingKey.current;
    pendingKey.current = '';
    if (prev === 'd' && k === 'd') {
      const cut = end < v.length ? end + 1 : end;
      const from = end === v.length && start > 0 ? start - 1 : start;
      return change(v.slice(0, from) + v.slice(cut), Math.min(from, v.length));
    }
    if (prev === 'g' && k === 'g') return caret(0);
    if (prev === 'Z' && k === 'Z') return run('x');
    switch (k) {
      case 'i':
        return toInsert(pos);
      case 'a':
        return toInsert(Math.min(pos + 1, end));
      case 'A':
        return toInsert(end);
      case 'I':
        return toInsert(start);
      case 'o':
        change(v.slice(0, end) + '\n' + v.slice(end), end + 1);
        return toInsert(end + 1);
      case 'O':
        change(v.slice(0, start) + '\n' + v.slice(start), start);
        return toInsert(start);
      case 'x':
        if (pos < end) change(v.slice(0, pos) + v.slice(pos + 1), pos);
        return;
      case 'u': {
        const last = undo.current.pop();
        if (last === undefined) return say('Already at oldest change');
        el.value = last;
        setText(last);
        return say('1 change; before #1');
      }
      case 'h':
        return caret(Math.max(pos - 1, start));
      case 'l':
        return caret(Math.min(pos + 1, end));
      case '0':
        return caret(start);
      case '$':
        return caret(end);
      case 'j': {
        if (end >= v.length) return;
        const n = bounds(v, end + 1);
        return caret(Math.min(n.start + pos - start, n.end));
      }
      case 'k': {
        if (start === 0) return;
        const p = bounds(v, start - 1);
        return caret(Math.min(p.start + pos - start, p.end));
      }
      case 'G':
        return caret(v.lastIndexOf('\n') + 1);
      case 'd':
      case 'g':
      case 'Z':
        pendingKey.current = k;
        return;
      case ':':
        setMode('command');
        say('');
        if (cmdEl.current) {
          cmdEl.current.value = '';
          cmdEl.current.focus();
        }
        return;
    }
  };

  const onCmdKey = (e: KeyboardEvent) => {
    const input = e.target as HTMLInputElement;
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      run(input.value);
    } else if (e.key === 'Escape' || (e.key === 'Backspace' && !input.value)) {
      e.preventDefault();
      input.value = '';
      toNormal();
    }
  };

  return (
    <div class={`editor vim mode-${mode}`} role="dialog" aria-label="Редактор vim" onKeyDown={onKey}>
      <div class="vim-body">
        <textarea
          ref={area}
          class="editor-area"
          spellcheck={false}
          autocapitalize="off"
          autocomplete="off"
          aria-label="Текст файла"
          readOnly={mode !== 'insert'}
          value={text}
          onInput={(e) => {
            setText((e.target as HTMLTextAreaElement).value);
            setModified(true);
          }}
        />
      </div>
      <div class={`editor-status ${error ? 'is-error' : ''}`}>
        <label class={`editor-prompt ${mode === 'command' ? '' : 'is-idle'}`}>
          :
          <input ref={cmdEl} onKeyDown={onCmdKey} spellcheck={false} autocapitalize="off" aria-label="Команда vim" tabIndex={mode === 'command' ? 0 : -1} />
        </label>
        {mode !== 'command' && <span>{mode === 'insert' ? '-- INSERT --' : status}</span>}
        <span class="vim-file">
          {name || '[No Name]'}
          {modified ? ' [+]' : ''}
        </span>
      </div>
      <div class="editor-keys">
        <button type="button" onClick={() => (modeRef.current === 'insert' ? toNormal() : toInsert(area.current?.selectionStart ?? 0))}>
          {mode === 'insert' ? <kbd>Esc</kbd> : <kbd>i</kbd>} {mode === 'insert' ? 'Обычный режим' : 'Режим вставки'}
        </button>
        <button type="button" onClick={() => run('wq')}>
          <kbd>:wq</kbd> Сохранить и выйти
        </button>
        <button type="button" onClick={() => run('q!')}>
          <kbd>:q!</kbd> Выйти без сохранения
        </button>
      </div>
    </div>
  );
}

function bounds(text: string, pos: number) {
  const start = text.lastIndexOf('\n', pos - 1) + 1;
  const nl = text.indexOf('\n', pos);
  return { start, end: nl < 0 ? text.length : nl };
}
