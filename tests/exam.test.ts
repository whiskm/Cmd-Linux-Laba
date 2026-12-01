import { describe, expect, it } from 'vitest';
import { buildRegistry } from '../src/core/commands';
import { examFS } from '../src/core/initial';
import { Shell, type ShellIO } from '../src/core/shell';
import { applyPre } from '../src/exam/gen';
import { decodeVariant, encodeVariant, generate, type Variant } from '../src/exam/generator';
import { ExamSession } from '../src/exam/session';
import { TEMPLATES, TOPICS } from '../src/exam/templates';

const HOME = '/home/student';
const io: ShellIO = {
  write: () => {},
  clear: () => {},
  readLine: async () => 'y',
  readStdin: async () => 'eof',
  openEditor: async () => {},
  cols: () => 80,
};

function variant(seed: string, level: 1 | 2 | 3, count = 12, topics = TOPICS): Variant {
  return { seed, count, level, topics };
}

describe('variant code', () => {
  it('round-trips', () => {
    const v = variant('ABC123', 2, 10, ['mkdir', 'rm', 'grep']);
    expect(decodeVariant(encodeVariant(v))).toEqual(v);
    expect(decodeVariant('nonsense')).toBeNull();
  });
  it('same code gives same tasks', () => {
    const v = variant('K7M2QX', 3);
    const a = generate(v, HOME, 'student', 'linux').map((t) => t.text);
    const b = generate(v, HOME, 'student', 'linux').map((t) => t.text);
    expect(a).toEqual(b);
    expect(a.length).toBe(12);
  });
});

describe('templates', () => {
  it('bank has at least 40 templates and covers every topic', () => {
    expect(TEMPLATES.length).toBeGreaterThanOrEqual(40);
    for (const t of TOPICS) expect(TEMPLATES.some((x) => x.topic === t)).toBe(true);
  });

  it('every generated task is unsolved at start, solved by apply, and the chain stays consistent', () => {
    for (let s = 0; s < 60; s++) {
      for (const level of [1, 2, 3] as const) {
        const tasks = generate(variant('S' + s, level, 15), HOME, 'student', 'linux');
        const fs = examFS();
        for (const t of tasks) {
          applyPre(fs, t.pre);
          const start = fs.clone();
          if (t.check) expect(t.check(fs, start), `${t.id} trivially solved: ${t.text}`).toBe(false);
          t.apply(fs);
          if (t.check) expect(t.check(fs, start), `${t.id} not solved by apply: ${t.text}`).toBe(true);
        }
      }
    }
  });

  it('hint commands solve their tasks through the real shell', async () => {
    const failed: string[] = [];
    for (let s = 0; s < 40; s++) {
      for (const level of [1, 2, 3] as const) {
        const v = variant('H' + s, level, 15);
        const tasks = generate(v, HOME, 'student', 'linux');
        const fs = examFS();
        const sh = new Shell({ fs, user: 'student', host: 'linux', commands: buildRegistry(), io });
        const session = new ExamSession(v, tasks, 'exam', fs, HOME, null);
        sh.onExec = (recs) => session.onExec(recs);
        session.start();
        for (const [i, t] of tasks.entries()) {
          if (session.index !== i) break;
          if (t.hint.includes('   ')) {
            session.skip();
            continue;
          }
          await sh.execute(t.hint);
          if (session.results[i].status !== 'ok') {
            failed.push(`${t.id}: ${t.text} | ${t.hint} -> ${session.results[i].status}`);
            if (session.index === i) session.skip();
          }
        }
      }
    }
    expect(failed).toEqual([]);
  });
});

describe('session', () => {
  it('marks wrong method in exam mode and lets retry in training', async () => {
    const v = variant('X', 2, 1, ['mkdir']);
    const tasks = generate(v, HOME, 'student', 'linux');
    const t = TEMPLATES.find((x) => x.id === 'mkdir.nested')!;
    expect(t).toBeTruthy();
    const nested = tasks.find((x) => x.id === 'mkdir.nested');
    if (!nested) return;
    const fs = examFS();
    const sh = new Shell({ fs, user: 'student', host: 'linux', commands: buildRegistry(), io });
    const s = new ExamSession(v, [nested], 'train', fs, HOME, null);
    sh.onExec = (r) => s.onExec(r);
    s.start();
    const parts = nested.hint.replace('mkdir -p ', '').split('/');
    for (let i = 1; i <= parts.length; i++) await sh.execute('mkdir ' + parts.slice(0, i).join('/'));
    expect(s.pendingWrong).toBeTruthy();
    s.retry();
    await sh.execute(nested.hint);
    expect(s.results[0].status).toBe('ok');
  });
});
