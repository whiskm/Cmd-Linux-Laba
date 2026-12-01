import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { buildRegistry } from '../core/commands';
import { examFS, homeOf } from '../core/initial';
import { Shell, type ShellIO } from '../core/shell';
import { byCommand, manText } from '../docs/content';
import { decodeVariant, encodeVariant, generate, usableTopics, type Variant } from '../exam/generator';
import { randomSeed } from '../exam/rng';
import { ExamSession, type ExamEvent, type ExamMode, type ExamSummary, type TaskResult } from '../exam/session';
import { TOPICS } from '../exam/templates';
import { addExam, CORE_TOPICS, commandEnabled, settings, useStore } from '../store';
import type { TermController } from '../term/controller';
import { takeExamPreset } from './bus';
import { Code, fmtDuration } from './format';

import { TermPane } from './TermPane';

const nullIO: ShellIO = {
  write: () => {},
  clear: () => {},
  readLine: async () => null,
  readStdin: async () => 'eof',
  openEditor: async () => {},
  cols: () => 80,
};

const plain = (s: string) => s.replace(/`([^`]+)`/g, '$1');

const LEVELS: { v: 1 | 2 | 3; label: string; note: string }[] = [
  { v: 1, label: 'Базовый', note: 'команды без опций' },
  { v: 2, label: 'Средний', note: 'основные опции: -p, -r, -u, дописывание в файл' },
  { v: 3, label: 'Сложный', note: 'несколько опций сразу, права, атрибуты' },
];

interface Running {
  session: ExamSession;
  shell: Shell;
}

export function ExamView({ active }: { active: boolean }) {
  const [run, setRun] = useState<Running | null>(null);
  const [result, setResult] = useState<ExamSummary | null>(null);
  const [preset, setPreset] = useState<string[] | null>(null);

  useEffect(() => {
    if (!active) return;
    const p = takeExamPreset();
    if (p) {
      setPreset(p);
      setResult(null);
    }
  }, [active]);

  useEffect(() => {
    if (!run) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [run]);

  const start = (v: Variant, mode: ExamMode) => {
    const s = settings.get();
    const home = homeOf(s.user);
    const tasks = generate(v, home, s.user, s.host);
    const fs = examFS(s.user, s.host);
    const shell = new Shell({
      fs,
      user: s.user,
      host: s.host,
      commands: buildRegistry(),
      io: nullIO,
      enabled: commandEnabled,
      blocked: new Map([['reset', 'недоступно во время зачёта: используйте кнопку «Начать задание заново»']]),
    });
    shell.manual = manText;
    const minutes = s.exam.timer && mode === 'exam' ? s.exam.minutes : null;
    const session = new ExamSession(v, tasks, mode, fs, home, minutes);
    setResult(null);
    setPreset(null);
    setRun({ session, shell });
  };

  const finish = (summary: ExamSummary) => {
    addExam(summary);
    setResult(summary);
    setRun(null);
  };

  return (
    <section class={`view view-exam ${active ? '' : 'is-hidden'}`} aria-hidden={!active}>
      {run ? (
        <ExamRun key={run.session.code + run.session.startedAt} run={run} onFinish={finish} />
      ) : result ? (
        <ExamResult summary={result} onRestart={start} onNew={() => setResult(null)} />
      ) : (
        <ExamSetup preset={preset} onStart={start} />
      )}
    </section>
  );
}

/* ---------------- Настройка ---------------- */

function ExamSetup({ preset, onStart }: { preset: string[] | null; onStart: (v: Variant, mode: ExamMode) => void }) {
  const s = useStore(settings);
  const ex = s.exam;
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState('');
  const [topics, setTopics] = useState<string[]>(preset ?? ex.topics);
  useEffect(() => {
    if (preset) setTopics(preset);
  }, [preset]);

  const available = TOPICS.filter(commandEnabled);
  const chosen = usableTopics(
    topics.filter((t) => available.includes(t)),
    ex.level,
  );
  const patch = (p: Partial<typeof ex>) => settings.set((cur) => ({ ...cur, exam: { ...cur.exam, ...p } }));
  const toggle = (t: string) => {
    const next = topics.includes(t) ? topics.filter((x) => x !== t) : [...topics, t];
    setTopics(next);
    if (!preset) patch({ topics: next });
  };

  const startNew = () => {
    if (!chosen.length) return;
    onStart({ seed: randomSeed(), count: ex.count, level: ex.level, topics: chosen }, ex.mode);
  };
  const startCode = () => {
    const v = decodeVariant(code);
    if (!v) return setCodeError('Код не распознан. Он выглядит так: K7M2QX-10-2-7FF.');
    const off = v.topics.filter((t) => !commandEnabled(t));
    if (off.length) return setCodeError(`В варианте есть отключённые команды: ${off.join(', ')}. Включите их в настройках.`);
    setCodeError('');
    onStart(v, ex.mode);
  };

  return (
    <div class="exam-setup">
      <div class="setup-intro">
        <h1>Зачёт</h1>
        <p>
          Как на лабораторной: задания идут по одному, вы вводите команды в терминал. Каждое следующее задание опирается на результат предыдущего. Засчитывается результат в файловой системе, а если задание требует опцию или одну команду, то и способ.
        </p>
      </div>

      <div class="setup-grid">
        <fieldset class="field">
          <legend>Режим</legend>
          <label class="choice">
            <input type="radio" name="mode" checked={ex.mode === 'train'} onChange={() => patch({ mode: 'train' })} />
            <span>
              <b>Тренировка</b>
              <small>Подсказки, повтор задания, без таймера, дерево файлов видно.</small>
            </span>
          </label>
          <label class="choice">
            <input type="radio" name="mode" checked={ex.mode === 'exam'} onChange={() => patch({ mode: 'exam' })} />
            <span>
              <b>Экзамен</b>
              <small>
                Без подсказок, {ex.timer ? `таймер ${ex.minutes} мин` : 'без таймера'}, дерево файлов {ex.treeInExam ? 'видно' : 'скрыто'}, пропуск считается ошибкой.
              </small>
            </span>
          </label>
        </fieldset>

        <fieldset class="field">
          <legend>Сложность</legend>
          {LEVELS.map((l) => (
            <label class="choice" key={l.v}>
              <input type="radio" name="level" checked={ex.level === l.v} onChange={() => patch({ level: l.v })} />
              <span>
                <b>{l.label}</b>
                <small>{l.note}</small>
              </span>
            </label>
          ))}
        </fieldset>

        <fieldset class="field">
          <legend>Заданий: {ex.count}</legend>
          <input type="range" min={5} max={30} value={ex.count} onInput={(e) => patch({ count: Number((e.target as HTMLInputElement).value) })} aria-label="Число заданий" />
          <div class="range-scale">
            <span>5</span>
            <span>30</span>
          </div>
        </fieldset>
      </div>

      <fieldset class="field topics">
        <legend>
          Команды в зачёте {preset ? <span class="note">(выбраны слабые места из статистики)</span> : null}
        </legend>
        <div class="topic-grid">
          {TOPICS.map((t) => {
            const enabled = available.includes(t);
            const core = CORE_TOPICS.includes(t);
            return (
              <label key={t} class={`topic ${enabled ? '' : 'is-off'}`} title={enabled ? byCommand(t)?.summary : 'Команда отключена в настройках'}>
                <input type="checkbox" disabled={!enabled} checked={enabled && topics.includes(t)} onChange={() => toggle(t)} />
                <code>{t}</code>
                {!core && <small>доп.</small>}
              </label>
            );
          })}
        </div>
        <div class="topic-actions">
          <button type="button" class="link" onClick={() => (setTopics(CORE_TOPICS), !preset && patch({ topics: CORE_TOPICS }))}>
            Только методичка
          </button>
          <button type="button" class="link" onClick={() => (setTopics(available), !preset && patch({ topics: available }))}>
            Все включённые
          </button>
        </div>
      </fieldset>

      <div class="setup-actions">
        <button type="button" class="primary" disabled={!chosen.length} onClick={startNew}>
          Начать {ex.mode === 'train' ? 'тренировку' : 'экзамен'}
        </button>
        <form
          class="code-form"
          onSubmit={(e) => {
            e.preventDefault();
            startCode();
          }}
        >
          <label>
            или пройти вариант по коду
            <input value={code} placeholder="K7M2QX-10-2-7FF" onInput={(e) => setCode((e.target as HTMLInputElement).value)} spellcheck={false} autocapitalize="characters" />
          </label>
          <button type="submit" disabled={!code.trim()}>
            Открыть вариант
          </button>
        </form>
        {codeError && <p class="error">{codeError}</p>}
        {!chosen.length && <p class="error">Выберите хотя бы одну команду.</p>}
      </div>
    </div>
  );
}

/* ---------------- Ход зачёта ---------------- */

function ExamRun({ run, onFinish }: { run: Running; onFinish: (s: ExamSummary) => void }) {
  const { session, shell } = run;
  const s = useStore(settings);
  const ctrl = useRef<TermController | null>(null);
  const [, force] = useState(0);
  const [hint, setHint] = useState<string | null>(null);
  const [wrong, setWrong] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const refresh = () => force((x) => x + 1);

  useEffect(() => {
    shell.onExec = (recs) => session.onExec(recs);
    const say = (t: string) => ctrl.current?.notify(t);
    const off = session.on((e: ExamEvent) => {
      if (e.type === 'start') {
        setHint(null);
        setWrong(null);
        if (e.restored.length) say(`\x1b[2m[зачёт] восстановлено для задания: ${e.restored.join(', ')}\x1b[0m`);
        say(`\x1b[1;33mЗадание ${e.index + 1} из ${session.tasks.length}:\x1b[0m ${plain(session.tasks[e.index].text)}`);
      } else if (e.type === 'done') {
        const n = e.index + 1;
        if (e.status === 'ok') say(`\x1b[1;32m✓ Задание ${n} выполнено\x1b[0m`);
        else if (e.status === 'wrong') say(`\x1b[1;31m✗ Задание ${n} не засчитано.\x1b[0m ${e.reason ?? ''}`);
        else if (e.status === 'skipped') say(`\x1b[33m→ Задание ${n} пропущено.${session.mode === 'train' ? ' Решение: ' + session.tasks[e.index].hint : ''}\x1b[0m`);
      } else if (e.type === 'wrongMethod') {
        setWrong(e.reason);
        say(`\x1b[1;31m! Результат верный, но способ не тот.\x1b[0m ${e.reason}`);
      } else if (e.type === 'finish') {
        onFinish(e.summary);
      }
      refresh();
    });
    return () => {
      off();
      shell.onExec = null;
    };
  }, [session, shell]);

  useEffect(() => {
    const id = setInterval(() => {
      setNow(Date.now());
      session.tick();
    }, 1000);
    return () => clearInterval(id);
  }, [session]);

  const onReady = (c: TermController) => {
    ctrl.current = c;
    // Первое задание объявляется после того, как терминал готов показать сообщение.
    queueMicrotask(() => {
      session.start();
      c.focus();
    });
  };

  const idx = session.index;
  const task = session.current;
  const res = session.results[idx];
  const left = session.deadline ? Math.max(session.deadline - now, 0) : null;
  const showTree = session.mode === 'train' ? s.showTree : s.exam.treeInExam;

  return (
    <div class={`exam-run mode-${session.mode}`}>
      <header class="run-head">
        <span class="run-mode">{session.mode === 'train' ? 'Тренировка' : 'Экзамен'}</span>
        <span class="run-code" title="Код варианта: по нему этот вариант можно пройти ещё раз">
          вариант <Code>{session.code}</Code>
        </span>
        {left !== null ? (
          <span class={`run-timer ${left < 60_000 ? 'is-low' : ''}`} aria-live="off">
            {fmtDuration(left, true)}
          </span>
        ) : (
          <span class="run-timer is-free">{fmtDuration(now - session.startedAt, true)}</span>
        )}
        <button type="button" class="ghost" onClick={() => confirm('Завершить зачёт? Оставшиеся задания не будут засчитаны.') && session.finish(false)}>
          Завершить
        </button>
      </header>

      <div class="run-body">
        <ol class="task-list" aria-label="Задания">
          {session.results.map((r, i) => (
            <TaskItem key={i} r={r} i={i} current={i === idx} reveal={i < idx || session.finished} />
          ))}
        </ol>

        <div class="run-main">
          {task && res && (
            <div class="task-card" aria-live="polite">
              <div class="task-num">
                Задание {idx + 1} <span>из {session.tasks.length}</span>
              </div>
              <p class="task-text">
                <TaskText text={task.text} />
              </p>
              <p class="task-note">Пути указаны от домашнего каталога ~. Начинайте в нём или перейдите командой cd.</p>
              {wrong && (
                <div class="task-warn">
                  <p>Результат верный, но способ не тот. {wrong}</p>
                  <div class="row">
                    <button type="button" onClick={() => (session.retry(), setWrong(null), refresh(), ctrl.current?.notify('\x1b[2m[зачёт] файлы возвращены к началу задания\x1b[0m'), ctrl.current?.focus())}>
                      Начать задание заново
                    </button>
                    <button type="button" class="ghost" onClick={() => session.acceptWrong()}>
                      Дальше без зачёта
                    </button>
                  </div>
                </div>
              )}
              {hint && (
                <p class="task-hint">
                  Подсказка: <Code>{hint}</Code>
                </p>
              )}
              <div class="task-actions">
                {session.mode === 'train' && (
                  <>
                    <button type="button" onClick={() => setHint(session.hint())} disabled={!!hint}>
                      Подсказка
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        session.retry();
                        setWrong(null);
                        ctrl.current?.notify('\x1b[2m[зачёт] файлы возвращены к началу задания\x1b[0m');
                        ctrl.current?.focus();
                      }}
                    >
                      Начать задание заново
                    </button>
                  </>
                )}
                <button type="button" class="ghost" onClick={() => (session.skip(), ctrl.current?.focus())}>
                  Пропустить
                </button>
              </div>
            </div>
          )}
          <TermPane shell={shell} showTree={showTree} onReady={onReady} class="exam-term" />
        </div>
      </div>
    </div>
  );
}

const STATUS_LABEL: Record<TaskResult['status'], string> = {
  pending: 'впереди',
  active: 'сейчас',
  ok: 'выполнено',
  wrong: 'не засчитано',
  skipped: 'пропущено',
  timeout: 'время вышло',
};

function TaskItem({ r, i, current, reveal }: { r: TaskResult; i: number; current: boolean; reveal: boolean }) {
  return (
    <li class={`task-item st-${r.status} ${current ? 'is-current' : ''}`}>
      <span class="ti-num">{i + 1}</span>
      <span class="ti-body">
        {reveal ? <code>{r.topic}</code> : <span class="ti-hidden">задание</span>}
        <small>{STATUS_LABEL[r.status]}</small>
      </span>
    </li>
  );
}

export function TaskText({ text }: { text: string }) {
  const parts = text.split(/`([^`]+)`/);
  return (
    <>
      {parts.map((p, i) => (i % 2 ? <code key={i}>{p}</code> : p))}
    </>
  );
}

/* ---------------- Итог ---------------- */

function ExamResult({ summary, onRestart, onNew }: { summary: ExamSummary; onRestart: (v: Variant, mode: ExamMode) => void; onNew: () => void }) {
  const failedTopics = useMemo(() => [...new Set(summary.tasks.filter((t) => t.status !== 'ok').map((t) => t.topic))], [summary]);
  const v = decodeVariant(summary.code)!;
  return (
    <div class="exam-result">
      <div class="result-head">
        <div class={`grade grade-${summary.grade}`} aria-label={`Оценка ${summary.grade}`}>
          {summary.grade}
        </div>
        <div>
          <h1>{summary.timedOut ? 'Время вышло' : 'Зачёт завершён'}</h1>
          <p class="result-line">
            Выполнено {summary.solved} из {summary.total} ({summary.percent}%). Время {fmtDuration(summary.durationMs)}. Ошибок в командах: {summary.errors}.
          </p>
          <p class="result-line muted">
            {summary.mode === 'train' ? 'Тренировка' : 'Экзамен'}, вариант <Code>{summary.code}</Code>. Шкала: 5 от 90%, 4 от 75%, 3 от 50%.
          </p>
        </div>
      </div>

      <table class="result-table">
        <thead>
          <tr>
            <th>№</th>
            <th>Задание</th>
            <th>Итог</th>
            <th>Ошибок</th>
            <th>Время</th>
          </tr>
        </thead>
        <tbody>
          {summary.tasks.map((t, i) => (
            <tr key={i} class={`st-${t.status}`}>
              <td>{i + 1}</td>
              <td>
                <TaskText text={t.text} />
                {t.status !== 'ok' && (
                  <div class="row-detail">
                    {t.reason && t.status === 'wrong' ? <span>{t.reason} </span> : null}
                    Решение: <Code>{t.hint}</Code> {byCommand(t.topic) && <a href={`#/docs/${byCommand(t.topic)!.slug}`}>статья о {t.topic}</a>}
                  </div>
                )}
                {t.hinted && t.status === 'ok' && <div class="row-detail">с подсказкой</div>}
              </td>
              <td class="st">{STATUS_LABEL[t.status]}</td>
              <td>{t.errors}</td>
              <td>{t.ms ? fmtDuration(t.ms) : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div class="result-actions">
        {failedTopics.length > 0 && (
          <button type="button" class="primary" onClick={() => onRestart({ seed: randomSeed(), count: Math.max(5, failedTopics.length * 2), level: v.level, topics: failedTopics }, summary.mode)}>
            Тренировать ошибки: {failedTopics.join(', ')}
          </button>
        )}
        <button type="button" onClick={() => onRestart(v, summary.mode)}>
          Пройти этот вариант ещё раз
        </button>
        <button type="button" class="ghost" onClick={onNew}>
          Новый вариант
        </button>
      </div>
      <p class="muted small">Код варианта можно отправить другу: у него будут те же задания в том же порядке ({encodeVariant(v)}).</p>
    </div>
  );
}
