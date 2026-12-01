import type { TermController } from '../term/controller';
import { go } from './router';

/** Связь между вкладками: кнопка «Попробовать» в методичке и тренировка слабых команд из статистики. */
let practice: TermController | null = null;
let queued: string | null = null;
let examPreset: string[] | null = null;

export function registerPractice(c: TermController | null) {
  practice = c;
  if (c && queued !== null) {
    c.setInput(queued);
    queued = null;
  }
}

export function tryInTerminal(cmd: string) {
  go('terminal');
  if (practice) {
    practice.setInput(cmd);
    setTimeout(() => practice?.focus(), 50);
  } else queued = cmd;
}

export function trainTopics(topics: string[]) {
  examPreset = topics;
  go('exam');
}

export function takeExamPreset(): string[] | null {
  const p = examPreset;
  examPreset = null;
  return p;
}
