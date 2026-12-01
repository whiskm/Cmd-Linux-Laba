import { examFS } from '../core/initial';
import { Gen, type Task } from './gen';
import { hash32, mulberry32, shuffle } from './rng';
import { TEMPLATES, TOPICS } from './templates';

export interface Variant {
  seed: string;
  count: number;
  level: 1 | 2 | 3;
  topics: string[];
}

/**
 * Код варианта: `SEED-COUNT-LEVEL-MASK`, например `K7M2QX-10-2-7FF`.
 * Маска хранит выбранные темы битами в порядке `TOPICS`.
 */
export function encodeVariant(v: Variant): string {
  let mask = 0;
  TOPICS.forEach((t, i) => {
    if (v.topics.includes(t)) mask |= 1 << i;
  });
  return `${v.seed}-${v.count}-${v.level}-${mask.toString(16).toUpperCase()}`;
}

export function decodeVariant(code: string): Variant | null {
  const m = /^([A-Z0-9]{4,12})-(\d{1,2})-([123])-([0-9A-F]{1,6})$/i.exec(code.trim());
  if (!m) return null;
  const count = parseInt(m[2], 10);
  const mask = parseInt(m[4], 16);
  const topics = TOPICS.filter((_, i) => mask & (1 << i));
  if (count < 1 || count > 30 || !topics.length) return null;
  return { seed: m[1].toUpperCase(), count, level: parseInt(m[3], 10) as 1 | 2 | 3, topics };
}

/** Темы, для которых есть шаблоны на выбранном уровне сложности. */
export function usableTopics(topics: string[], level: number): string[] {
  return topics.filter((t) => TEMPLATES.some((x) => x.topic === t && x.level <= level));
}

/**
 * Генерирует цепочку заданий. Модель ФС проходит все задания по порядку,
 * поэтому каждое следующее задание опирается на результат предыдущих.
 */
export function generate(v: Variant, home: string, user: string, host: string): Task[] {
  const rng = mulberry32(hash32(encodeVariant(v)));
  const fs = examFS(user, host);
  let t = Date.UTC(2026, 0, 1);
  fs.now = () => (t += 1000);
  const g = new Gen(rng, fs, home, v.level);
  const pool = TEMPLATES.filter((x) => v.topics.includes(x.topic) && x.level <= v.level);
  if (!pool.length) return [];
  const topics = [...new Set(pool.map((x) => x.topic))];
  const tasks: Task[] = [];
  let queue: string[] = [];
  const lastIds: string[] = [];

  for (let i = 0; i < v.count; i++) {
    if (!queue.length) queue = shuffle(rng, topics);
    const topic = queue.shift()!;
    // Шаблоны текущего уровня выпадают вдвое чаще, недавние шаблоны откладываются в конец.
    const cands = pool
      .filter((x) => x.topic === topic)
      .map((x) => ({ x, k: rng() * (x.level === v.level ? 2 : 1) * (lastIds.includes(x.id) ? 0.1 : 1) }))
      .sort((a, b) => b.k - a.k)
      .map((c) => c.x);
    const fallback = shuffle(rng, pool.filter((x) => x.topic !== topic));
    let task: Task | null = null;
    for (const tpl of [...cands, ...fallback]) {
      const snapshot = fs.clone();
      g.pre = [];
      const made = tpl.make(g);
      if (made) {
        task = { ...made, id: tpl.id, topic: tpl.topic, pre: g.pre };
        break;
      }
      fs.replaceWith(snapshot);
    }
    if (!task) break;
    task.apply(fs);
    tasks.push(task);
    lastIds.push(task.id);
    if (lastIds.length > 6) lastIds.shift();
  }
  return tasks;
}
