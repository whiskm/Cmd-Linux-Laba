import { useMemo, useState } from 'preact/hooks';
import { byCommand } from '../docs/content';
import { stats, useStore } from '../store';
import { trainTopics } from './bus';
import { Bars, ScoreLine } from './charts';
import { TaskText } from './ExamView';
import { Code, fmtDate, fmtDuration } from './format';

export function StatsView({ active }: { active: boolean }) {
  const data = useStore(stats);
  const [open, setOpen] = useState<number | null>(null);
  const exams = data.exams;

  const byTopic = useMemo(() => {
    const m = new Map<string, { total: number; ok: number }>();
    for (const e of exams)
      for (const t of e.tasks) {
        const cur = m.get(t.topic) ?? { total: 0, ok: 0 };
        cur.total++;
        if (t.status === 'ok') cur.ok++;
        m.set(t.topic, cur);
      }
    return [...m.entries()].map(([topic, v]) => ({ topic, ...v, pct: Math.round((v.ok / v.total) * 100) })).sort((a, b) => a.pct - b.pct || b.total - a.total);
  }, [exams]);

  const weak = byTopic.filter((t) => t.total >= 2 && t.pct < 100).slice(0, 3);
  const practice = Object.entries(data.practice).sort((a, b) => b[1].runs - a[1].runs);
  const practiceRuns = practice.reduce((a, [, v]) => a + v.runs, 0);
  const avg = exams.length ? Math.round(exams.reduce((a, e) => a + e.percent, 0) / exams.length) : 0;
  const best = exams.length ? Math.max(...exams.map((e) => e.percent)) : 0;
  const examTime = exams.reduce((a, e) => a + e.durationMs, 0);
  const recent = exams.slice(-30);

  return (
    <section class={`view view-stats ${active ? '' : 'is-hidden'}`} aria-hidden={!active}>
      <h1>Статистика</h1>
      {!exams.length && !practiceRuns ? (
        <div class="empty">
          <p>Здесь появятся результаты зачётов и точность по каждой команде.</p>
          <p>
            <a href="#/exam" class="button primary">
              Пройти первый зачёт
            </a>{' '}
            <a href="#/terminal" class="button ghost">
              Открыть терминал
            </a>
          </p>
        </div>
      ) : (
        <>
          <dl class="tiles">
            <div>
              <dt>Зачётов пройдено</dt>
              <dd>{exams.length}</dd>
            </div>
            <div>
              <dt>Средний результат</dt>
              <dd>{exams.length ? `${avg}%` : 'нет'}</dd>
            </div>
            <div>
              <dt>Лучший результат</dt>
              <dd>{exams.length ? `${best}%` : 'нет'}</dd>
            </div>
            <div>
              <dt>Время в зачётах</dt>
              <dd>{fmtDuration(examTime)}</dd>
            </div>
            <div>
              <dt>Команд в практике</dt>
              <dd>{practiceRuns}</dd>
            </div>
          </dl>

          {recent.length > 0 && (
            <section class="panel">
              <h2>Результаты зачётов</h2>
              <p class="muted small">Линии отмечают границы оценок 3, 4 и 5.</p>
              <ScoreLine points={recent.map((e) => ({ label: fmtDate(e.date), value: e.percent }))} />
            </section>
          )}

          {byTopic.length > 0 && (
            <section class="panel">
              <h2>Точность по командам</h2>
              <p class="muted small">Доля заданий, выполненных правильно. Сверху команды, с которыми сложнее всего.</p>
              <Bars bars={byTopic.map((t) => ({ label: t.topic, value: t.pct, note: `${t.ok} из ${t.total}` }))} />
              {weak.length > 0 && (
                <div class="weak">
                  <p>
                    Слабые места:{' '}
                    {weak.map((w, i) => (
                      <span key={w.topic}>
                        {i ? ', ' : ''}
                        <a href={`#/docs/${byCommand(w.topic)?.slug ?? ''}`}>
                          <code>{w.topic}</code>
                        </a>{' '}
                        ({w.pct}%)
                      </span>
                    ))}
                    .
                  </p>
                  <button type="button" class="primary" onClick={() => trainTopics(weak.map((w) => w.topic))}>
                    Тренировать эти команды
                  </button>
                </div>
              )}
            </section>
          )}

          {practice.length > 0 && (
            <section class="panel">
              <h2>Свободная практика</h2>
              <table class="data">
                <thead>
                  <tr>
                    <th>Команда</th>
                    <th>Запусков</th>
                    <th>С ошибкой</th>
                  </tr>
                </thead>
                <tbody>
                  {practice.slice(0, 15).map(([name, v]) => (
                    <tr key={name}>
                      <td>
                        <code>{name}</code>
                      </td>
                      <td>{v.runs}</td>
                      <td>
                        {v.errors} <span class="muted">({Math.round((v.errors / v.runs) * 100)}%)</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          {exams.length > 0 && (
            <section class="panel">
              <h2>История</h2>
              <table class="data history">
                <thead>
                  <tr>
                    <th>Дата</th>
                    <th>Режим</th>
                    <th>Вариант</th>
                    <th>Результат</th>
                    <th>Оценка</th>
                    <th>Время</th>
                  </tr>
                </thead>
                <tbody>
                  {[...exams].reverse().map((e, ri) => {
                    const i = exams.length - 1 - ri;
                    return (
                      <>
                        <tr key={i} class="clickable" onClick={() => setOpen(open === i ? null : i)} aria-expanded={open === i}>
                          <td>{fmtDate(e.date)}</td>
                          <td>{e.mode === 'train' ? 'тренировка' : 'экзамен'}</td>
                          <td>
                            <Code>{e.code}</Code>
                          </td>
                          <td>
                            {e.solved}/{e.total} ({e.percent}%)
                          </td>
                          <td class={`grade-cell grade-${e.grade}`}>{e.grade}</td>
                          <td>{fmtDuration(e.durationMs)}</td>
                        </tr>
                        {open === i && (
                          <tr class="detail" key={i + 'd'}>
                            <td colSpan={6}>
                              <ol>
                                {e.tasks.map((t, k) => (
                                  <li key={k} class={`st-${t.status}`}>
                                    <TaskText text={t.text} /> <span class="muted">({t.status === 'ok' ? 'выполнено' : t.status === 'wrong' ? 'не засчитано' : t.status === 'timeout' ? 'время вышло' : 'пропущено'})</span>
                                  </li>
                                ))}
                              </ol>
                            </td>
                          </tr>
                        )}
                      </>
                    );
                  })}
                </tbody>
              </table>
            </section>
          )}

          <p>
            <button
              type="button"
              class="ghost danger"
              onClick={() => {
                if (confirm('Удалить всю статистику? Это нельзя отменить.')) stats.reset();
              }}
            >
              Сбросить статистику
            </button>
          </p>
        </>
      )}
    </section>
  );
}
