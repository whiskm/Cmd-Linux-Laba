/**
 * Разбор командной строки в духе bash: кавычки, экранирование, переменные,
 * перенаправления `>`, `>>`, `<`, `2>`, конвейеры `|` и списки `;`, `&&`, `||`.
 */

/** Слово с пометкой для каждого символа: `true`, если символ был в кавычках или экранирован. */
export interface Word {
  text: string;
  quoted: boolean[];
}

export type RedirOp = '>' | '>>' | '<' | '2>' | '2>>' | '&>';
export interface Redir {
  op: RedirOp;
  target: Word;
}
export interface SimpleCmd {
  words: Word[];
  redirs: Redir[];
}
export interface Pipeline {
  cmds: SimpleCmd[];
}
export type ListOp = ';' | '&&' | '||';
export interface ListItem {
  pipeline: Pipeline;
  next: ListOp | null;
}

type Op = RedirOp | ListOp | '|';
type Token = { k: 'w'; w: Word } | { k: 'op'; op: Op };

export type ParseResult = { ok: true; list: ListItem[] } | { ok: false; error: string };

const NAME_RE = /[A-Za-z_][A-Za-z0-9_]*/y;

export function tokenize(line: string, env: Record<string, string>): Token[] | string {
  const tokens: Token[] = [];
  let text = '';
  let quoted: boolean[] = [];
  let started = false;

  const push = (s: string, q: boolean) => {
    text += s;
    for (let k = 0; k < s.length; k++) quoted.push(q);
    started = true;
  };
  const endWord = () => {
    if (started) tokens.push({ k: 'w', w: { text, quoted } });
    text = '';
    quoted = [];
    started = false;
  };
  /** Раскрывает `$NAME`, `${NAME}`, `$?` начиная с позиции после `$`. Возвращает новую позицию. */
  const expandVar = (i: number, q: boolean): number => {
    if (line[i] === '?') {
      push(env['?'] ?? '0', true);
      return i + 1;
    }
    if (line[i] === '{') {
      const end = line.indexOf('}', i);
      if (end < 0) {
        push('${', q);
        return i + 1;
      }
      push(env[line.slice(i + 1, end)] ?? '', true);
      return end + 1;
    }
    NAME_RE.lastIndex = i;
    const m = NAME_RE.exec(line);
    if (!m) {
      push('$', q);
      return i;
    }
    // Значение переменной не участвует в раскрытии масок, поэтому помечается как «в кавычках».
    // Пустая переменная вне кавычек не создаёт слова, как в bash.
    const val = env[m[0]] ?? '';
    if (val || q) push(val, true);
    return i + m[0].length;
  };

  let i = 0;
  while (i < line.length) {
    const c = line[i];
    if (c === ' ' || c === '\t') {
      endWord();
      i++;
    } else if (c === '#' && !started) {
      break;
    } else if (c === '\\') {
      if (i + 1 < line.length) push(line[i + 1], true);
      i += 2;
    } else if (c === "'") {
      const end = line.indexOf("'", i + 1);
      if (end < 0) return "unexpected EOF while looking for matching `''";
      push(line.slice(i + 1, end), true);
      i = end + 1;
    } else if (c === '"') {
      i++;
      started = true;
      for (;;) {
        if (i >= line.length) return 'unexpected EOF while looking for matching `"\'';
        const ch = line[i];
        if (ch === '"') {
          i++;
          break;
        }
        if (ch === '\\' && i + 1 < line.length && '"\\$`'.includes(line[i + 1])) {
          push(line[i + 1], true);
          i += 2;
        } else if (ch === '$') {
          i = expandVar(i + 1, true);
        } else {
          push(ch, true);
          i++;
        }
      }
    } else if (c === '$') {
      i = expandVar(i + 1, false);
    } else if (c === '|' || c === '&' || c === ';' || c === '>' || c === '<') {
      const two = line.slice(i, i + 2);
      let op: Op;
      if (c === '>' && text === '2' && quoted.length === 1 && !quoted[0]) {
        // `2>` и `2>>`: двойка перед `>` без пробела означает поток ошибок.
        text = '';
        quoted = [];
        started = false;
        op = line[i + 1] === '>' ? '2>>' : '2>';
        i += op.length - 1;
      } else {
        endWord();
        if (two === '>>' || two === '&&' || two === '||' || two === '&>') {
          op = two as Op;
          i += 2;
        } else {
          op = (c === '&' ? ';' : c) as Op;
          i += 1;
        }
      }
      tokens.push({ k: 'op', op });
    } else {
      push(c, false);
      i++;
    }
  }
  endWord();
  return tokens;
}

const isRedir = (op: Op): op is RedirOp => ['>', '>>', '<', '2>', '2>>', '&>'].includes(op);

export function parse(line: string, env: Record<string, string> = {}): ParseResult {
  const toks = tokenize(line, env);
  if (typeof toks === 'string') return { ok: false, error: toks };
  const list: ListItem[] = [];
  let pos = 0;
  const unexpected = (t?: Token) => ({
    ok: false as const,
    error: `syntax error near unexpected token \`${t ? (t.k === 'op' ? t.op : t.w.text) : 'newline'}'`,
  });

  while (pos < toks.length) {
    const pipeline: Pipeline = { cmds: [] };
    for (;;) {
      const cmd: SimpleCmd = { words: [], redirs: [] };
      while (pos < toks.length) {
        const t = toks[pos];
        if (t.k === 'w') {
          cmd.words.push(t.w);
          pos++;
        } else if (isRedir(t.op)) {
          const target = toks[pos + 1];
          if (!target || target.k !== 'w') return unexpected(target);
          cmd.redirs.push({ op: t.op, target: target.w });
          pos += 2;
        } else break;
      }
      if (!cmd.words.length && !cmd.redirs.length) return unexpected(toks[pos]);
      pipeline.cmds.push(cmd);
      const t = toks[pos];
      if (t && t.k === 'op' && t.op === '|') {
        pos++;
        if (pos >= toks.length) return unexpected();
        continue;
      }
      break;
    }
    const t = toks[pos];
    let next: ListOp | null = null;
    if (t && t.k === 'op') {
      next = t.op as ListOp;
      pos++;
      if ((next === '&&' || next === '||') && pos >= toks.length) return unexpected();
    }
    list.push({ pipeline, next });
  }
  return { ok: true, list };
}

export const plainWord = (text: string): Word => ({ text, quoted: Array(text.length).fill(false) });
