import type { VFS } from '../core/fs';
import { relToHome } from '../core/path';
import type { CmdRecord } from '../core/shell';
import { applyPre, type Task } from './gen';
import { encodeVariant, type Variant } from './generator';

export type ExamMode = 'train' | 'exam';
export type TaskStatus = 'pending' | 'active' | 'ok' | 'wrong' | 'skipped' | 'timeout';

export interface TaskResult {
  id: string;
  topic: string;
  text: string;
  hint: string;
  status: TaskStatus;
  /** Команды, завершившиеся с ошибкой. */
  errors: number;
  /** Все введённые команды. */
  commands: number;
  ms: number;
  hinted: boolean;
  reason?: string;
}

export interface ExamSummary {
  code: string;
  mode: ExamMode;
  date: number;
  durationMs: number;
  total: number;
  solved: number;
  percent: number;
  grade: 2 | 3 | 4 | 5;
  errors: number;
  timedOut: boolean;
  tasks: TaskResult[];
}

export type ExamEvent =
  | { type: 'start'; index: number; restored: string[] }
  | { type: 'done'; index: number; status: TaskStatus; reason?: string }
  | { type: 'wrongMethod'; index: number; reason: string }
  | { type: 'finish'; summary: ExamSummary };

export function gradeOf(percent: number): 2 | 3 | 4 | 5 {
  if (percent >= 90) return 5;
  if (percent >= 75) return 4;
  if (percent >= 50) return 3;
  return 2;
}

/** Ход зачёта: текущее задание, проверка после каждой команды, пропуск, повтор, таймер. */
export class ExamSession {
  results: TaskResult[];
  index = 0;
  finished = false;
  startedAt = Date.now();
  deadline: number | null;
  /** Ожидает решения студента: результат верный, способ нет (только тренировка). */
  pendingWrong: string | null = null;
  summary: ExamSummary | null = null;
  private snapshot: VFS;
  private taskStart = Date.now();
  private recs: CmdRecord[] = [];
  private listeners = new Set<(e: ExamEvent) => void>();

  constructor(
    public variant: Variant,
    public tasks: Task[],
    public mode: ExamMode,
    public fs: VFS,
    public home: string,
    public minutes: number | null,
  ) {
    this.results = tasks.map((t) => ({ id: t.id, topic: t.topic, text: t.text, hint: t.hint, status: 'pending', errors: 0, commands: 0, ms: 0, hinted: false }));
    this.deadline = null;
    this.snapshot = fs.clone();
  }

  get code() {
    return encodeVariant(this.variant);
  }
  get current(): Task | null {
    return this.finished ? null : (this.tasks[this.index] ?? null);
  }

  on(fn: (e: ExamEvent) => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit(e: ExamEvent) {
    for (const fn of this.listeners) fn(e);
  }

  start() {
    this.startedAt = Date.now();
    this.deadline = this.minutes ? this.startedAt + this.minutes * 60_000 : null;
    this.prepare();
  }

  private prepare() {
    const t = this.tasks[this.index];
    const restored = applyPre(this.fs, t.pre).map((p) => relToHome(p, this.home));
    this.snapshot = this.fs.clone();
    this.recs = [];
    this.pendingWrong = null;
    this.taskStart = Date.now();
    this.results[this.index].status = 'active';
    this.emit({ type: 'start', index: this.index, restored });
  }

  /** Вызывается оболочкой после каждой введённой строки. */
  onExec(recs: CmdRecord[]) {
    if (this.finished || !recs.length) return;
    const r = this.results[this.index];
    r.commands += recs.length;
    r.errors += recs.filter((x) => x.exit !== 0 && x.exit !== 130).length;
    if (this.pendingWrong) return;
    this.recs.push(...recs);
    this.evaluate();
  }

  private evaluate() {
    const t = this.tasks[this.index];
    const needOk = !t.need || this.recs.some((r) => t.need!.test(r));
    if (t.check) {
      if (!t.check(this.fs, this.snapshot)) return;
      if (needOk) return this.complete('ok');
      if (this.mode === 'train') {
        this.pendingWrong = t.need!.msg;
        this.emit({ type: 'wrongMethod', index: this.index, reason: t.need!.msg });
        return;
      }
      return this.complete('wrong', t.need!.msg);
    }
    if (needOk) this.complete('ok');
  }

  private complete(status: TaskStatus, reason?: string) {
    const r = this.results[this.index];
    r.status = status;
    r.reason = reason;
    r.ms = Date.now() - this.taskStart;
    this.emit({ type: 'done', index: this.index, status, reason });
    this.index++;
    if (this.index >= this.tasks.length) this.finish(false);
    else this.prepare();
  }

  hint(): string | null {
    if (this.mode !== 'train' || !this.current) return null;
    this.results[this.index].hinted = true;
    return this.current.hint;
  }

  /** Пропуск: решение применяется к ФС, чтобы следующие задания остались выполнимыми. */
  skip() {
    const t = this.current;
    if (!t) return;
    applyPre(this.fs, t.pre);
    t.apply(this.fs);
    this.complete('skipped', 'Задание пропущено.');
  }

  /** Тренировка: вернуть ФС к началу задания и попробовать снова. */
  retry() {
    if (!this.current) return;
    this.fs.replaceWith(this.snapshot);
    this.recs = [];
    this.pendingWrong = null;
  }

  /** Тренировка: принять неверный способ и перейти дальше. */
  acceptWrong() {
    if (this.pendingWrong) this.complete('wrong', this.pendingWrong);
  }

  /** Возвращает `true`, если время вышло и зачёт завершён. */
  tick(): boolean {
    if (this.finished || !this.deadline || Date.now() < this.deadline) return false;
    this.finish(true);
    return true;
  }

  finish(timedOut: boolean) {
    if (this.finished) return;
    this.finished = true;
    for (const r of this.results) {
      if (r.status === 'active' || r.status === 'pending') {
        if (r.status === 'active') r.ms = Date.now() - this.taskStart;
        r.status = timedOut ? 'timeout' : 'skipped';
      }
    }
    const solved = this.results.filter((r) => r.status === 'ok').length;
    const percent = this.results.length ? Math.round((solved / this.results.length) * 100) : 0;
    this.summary = {
      code: this.code,
      mode: this.mode,
      date: this.startedAt,
      durationMs: Date.now() - this.startedAt,
      total: this.results.length,
      solved,
      percent,
      grade: gradeOf(percent),
      errors: this.results.reduce((a, r) => a + r.errors, 0),
      timedOut,
      tasks: this.results.map((r) => ({ ...r })),
    };
    this.emit({ type: 'finish', summary: this.summary });
  }
}
