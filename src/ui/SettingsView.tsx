import { useRef, useState } from 'preact/hooks';
import { EXTRA } from '../core/commands';
import { TOPICS } from '../exam/templates';
import { CORE_TOPICS, exportAll, HOST_RE, importAll, settings, USER_RE, useStore, wipeAll, type Settings, type TermScheme, type Theme } from '../store';
import { SCHEMES } from '../term/themes';

export const REPO_URL = 'https://github.com/whiskm/Cmd-Linux-Laba';

export function SettingsView({ active }: { active: boolean }) {
  const s = useStore(settings);
  const set = (p: Partial<Settings>) => settings.set((c) => ({ ...c, ...p }));
  const setExam = (p: Partial<Settings['exam']>) => settings.set((c) => ({ ...c, exam: { ...c.exam, ...p } }));
  const [user, setUser] = useState(s.user);
  const [host, setHost] = useState(s.host);
  const [msg, setMsg] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const extrasOn = EXTRA.some((c) => s.extras[c.name]);

  const download = () => {
    const blob = new Blob([exportAll()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `cmd-linux-laba-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const upload = async (f: File) => {
    const err = importAll(await f.text());
    if (err) setMsg(err);
    else location.reload();
  };

  return (
    <section class={`view view-settings ${active ? '' : 'is-hidden'}`} aria-hidden={!active}>
      <h1>Настройки</h1>
      <p class="muted">Настройки применяются сразу и хранятся в этом браузере.</p>

      <div class="settings">
        <section class="set-group">
          <h2>Внешний вид</h2>
          <div class="set-row">
            <span class="set-label">Тема сайта</span>
            <div class="seg" role="radiogroup" aria-label="Тема сайта">
              {(
                [
                  ['system', 'Как в системе'],
                  ['light', 'Светлая'],
                  ['dark', 'Тёмная'],
                ] as [Theme, string][]
              ).map(([v, l]) => (
                <label key={v} class={s.theme === v ? 'is-on' : ''}>
                  <input type="radio" name="theme" checked={s.theme === v} onChange={() => set({ theme: v })} />
                  {l}
                </label>
              ))}
            </div>
          </div>
          <div class="set-row">
            <span class="set-label">Цвета терминала</span>
            <div class="schemes" role="radiogroup" aria-label="Цвета терминала">
              {(Object.keys(SCHEMES) as TermScheme[]).map((k) => {
                const t = SCHEMES[k].theme;
                return (
                  <label key={k} class={`scheme ${s.termScheme === k ? 'is-on' : ''}`}>
                    <input type="radio" name="scheme" checked={s.termScheme === k} onChange={() => set({ termScheme: k })} />
                    <span class="scheme-preview" style={{ background: t.background, color: t.foreground }} aria-hidden="true">
                      <span style={{ color: t.brightGreen }}>student@linux</span>:<span style={{ color: t.brightBlue }}>~</span>$ ls
                    </span>
                    <span>{SCHEMES[k].label}</span>
                  </label>
                );
              })}
            </div>
          </div>
          <div class="set-row">
            <label class="set-label" for="fs">
              Размер шрифта терминала: {s.fontSize} px
            </label>
            <input id="fs" type="range" min={12} max={24} value={s.fontSize} onInput={(e) => set({ fontSize: Number((e.target as HTMLInputElement).value) })} />
          </div>
        </section>

        <section class="set-group">
          <h2>Терминал</h2>
          <div class="set-row two">
            <label>
              Имя пользователя
              <input
                value={user}
                spellcheck={false}
                autocapitalize="off"
                onInput={(e) => {
                  const v = (e.target as HTMLInputElement).value;
                  setUser(v);
                  if (USER_RE.test(v)) set({ user: v });
                }}
                aria-invalid={!USER_RE.test(user)}
              />
              {!USER_RE.test(user) && <small class="error">Строчные латинские буквы, цифры, _ и -, начиная с буквы.</small>}
            </label>
            <label>
              Имя компьютера
              <input
                value={host}
                spellcheck={false}
                autocapitalize="off"
                onInput={(e) => {
                  const v = (e.target as HTMLInputElement).value;
                  setHost(v);
                  if (HOST_RE.test(v)) set({ host: v });
                }}
                aria-invalid={!HOST_RE.test(host)}
              />
              {!HOST_RE.test(host) && <small class="error">Латинские буквы, цифры и дефис.</small>}
            </label>
          </div>
          <p class="muted small">
            Приглашение будет выглядеть так: <code>{s.user}@{s.host}:~$</code>. Домашний каталог: <code>/home/{s.user}</code>.
          </p>
          <Toggle checked={s.showTree} onChange={(v) => set({ showTree: v })} label="Показывать дерево файлов рядом с терминалом" />
          <Toggle checked={s.keyBar} onChange={(v) => set({ keyBar: v })} label="Панель клавиш Tab, стрелок и Ctrl под терминалом" note="На телефоне панель видна всегда." />
          <Toggle checked={s.beep} onChange={(v) => set({ beep: v })} label="Звуковой сигнал при ошибке команды" />
        </section>

        <section class="set-group">
          <h2>Дополнительные команды</h2>
          <p class="muted small">Этих команд нет в методичке. Отключённая команда отвечает «command not found», пропадает из методички и зачёта.</p>
          <Toggle
            checked={extrasOn}
            onChange={(v) => set({ extras: Object.fromEntries(EXTRA.map((c) => [c.name, v])) })}
            label="Включить дополнительные команды"
          />
          <div class="extra-list">
            {EXTRA.map((c) => (
              <label key={c.name} class="check">
                <input type="checkbox" checked={!!s.extras[c.name]} onChange={(e) => set({ extras: { ...s.extras, [c.name]: (e.target as HTMLInputElement).checked } })} />
                <code>{c.name}</code> <span class="muted">{c.summary}</span>
              </label>
            ))}
          </div>
        </section>

        <section class="set-group">
          <h2>Зачёт</h2>
          <div class="set-row">
            <label class="set-label" for="cnt">
              Заданий в варианте: {s.exam.count}
            </label>
            <input id="cnt" type="range" min={5} max={30} value={s.exam.count} onInput={(e) => setExam({ count: Number((e.target as HTMLInputElement).value) })} />
          </div>
          <div class="set-row">
            <span class="set-label">Режим по умолчанию</span>
            <div class="seg">
              <label class={s.exam.mode === 'train' ? 'is-on' : ''}>
                <input type="radio" name="emode" checked={s.exam.mode === 'train'} onChange={() => setExam({ mode: 'train' })} />
                Тренировка
              </label>
              <label class={s.exam.mode === 'exam' ? 'is-on' : ''}>
                <input type="radio" name="emode" checked={s.exam.mode === 'exam'} onChange={() => setExam({ mode: 'exam' })} />
                Экзамен
              </label>
            </div>
          </div>
          <div class="set-row">
            <span class="set-label">Сложность</span>
            <div class="seg">
              {([1, 2, 3] as const).map((l) => (
                <label key={l} class={s.exam.level === l ? 'is-on' : ''}>
                  <input type="radio" name="lvl" checked={s.exam.level === l} onChange={() => setExam({ level: l })} />
                  {['Базовая', 'Средняя', 'Сложная'][l - 1]}
                </label>
              ))}
            </div>
          </div>
          <Toggle checked={s.exam.timer} onChange={(v) => setExam({ timer: v })} label="Таймер в режиме экзамена" />
          {s.exam.timer && (
            <div class="set-row">
              <label class="set-label" for="min">
                Время на экзамен: {s.exam.minutes} мин
              </label>
              <input id="min" type="range" min={5} max={60} step={5} value={s.exam.minutes} onInput={(e) => setExam({ minutes: Number((e.target as HTMLInputElement).value) })} />
            </div>
          )}
          <Toggle checked={s.exam.treeInExam} onChange={(v) => setExam({ treeInExam: v })} label="Показывать дерево файлов в режиме экзамена" note="На настоящей лабораторной дерева нет: смотрите содержимое командой ls." />
          <div class="set-row">
            <span class="set-label">Команды по умолчанию</span>
            <div class="topic-grid">
              {TOPICS.filter((t) => CORE_TOPICS.includes(t) || s.extras[t]).map((t) => (
                <label key={t} class="topic">
                  <input
                    type="checkbox"
                    checked={s.exam.topics.includes(t)}
                    onChange={(e) => setExam({ topics: (e.target as HTMLInputElement).checked ? [...s.exam.topics, t] : s.exam.topics.filter((x) => x !== t) })}
                  />
                  <code>{t}</code>
                </label>
              ))}
            </div>
          </div>
        </section>

        <section class="set-group">
          <h2>Методичка</h2>
          <Toggle checked={s.showPitfalls} onChange={(v) => set({ showPitfalls: v })} label="Показывать разделы «Типичные ошибки»" />
        </section>

        <section class="set-group">
          <h2>Данные</h2>
          <p class="muted small">Файл экспорта содержит настройки, статистику и файлы терминала. Его можно открыть на другом устройстве.</p>
          <div class="row">
            <button type="button" onClick={download}>
              Скачать данные
            </button>
            <button type="button" onClick={() => fileRef.current?.click()}>
              Загрузить из файла
            </button>
            <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => {
              const f = (e.target as HTMLInputElement).files?.[0];
              if (f) void upload(f);
            }} />
            <button
              type="button"
              class="ghost danger"
              onClick={() => {
                if (confirm('Удалить все данные тренажёра: настройки, статистику и файлы терминала?')) {
                  wipeAll();
                  location.reload();
                }
              }}
            >
              Удалить все данные
            </button>
          </div>
          {msg && <p class="error">{msg}</p>}
        </section>

        <section class="set-group about">
          <h2>О проекте</h2>
          <p>
            Тренажёр к лабораторной работе «Команды Linux». Открытый исходный код:{' '}
            <a href={REPO_URL} target="_blank" rel="noopener">
              github.com/whiskm/Cmd-Linux-Laba
            </a>
            .
          </p>
          <p>
            Нашли ошибку или неточность в методичке?{' '}
            <a href={`${REPO_URL}/issues/new`} target="_blank" rel="noopener">
              Создайте issue на GitHub
            </a>
            .
          </p>
          <p class="muted small">
            Версия {__APP_VERSION__}, сборка <code>{__COMMIT__}</code>. Терминал работает в браузере: настоящая система не затрагивается.
          </p>
        </section>
      </div>
    </section>
  );
}

function Toggle({ checked, onChange, label, note }: { checked: boolean; onChange: (v: boolean) => void; label: string; note?: string }) {
  return (
    <label class="toggle">
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange((e.target as HTMLInputElement).checked)} />
      <span class="toggle-ui" aria-hidden="true" />
      <span>
        {label}
        {note && <small class="muted">{note}</small>}
      </span>
    </label>
  );
}
