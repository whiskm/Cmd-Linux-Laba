import { useMemo } from 'preact/hooks';
import { settings, useStore } from '../store';
import { registerPractice } from './bus';
import { practiceShell } from './practice';
import { TermPane } from './TermPane';

const GREETING =
  '\x1b[1mТренажёр команд Linux.\x1b[0m Введите \x1b[1;33mhelp\x1b[0m, чтобы увидеть список команд, или \x1b[1;33mman mkdir\x1b[0m для справки.\n' +
  'Файлы этого терминала сохраняются в браузере. Команда \x1b[1;33mreset\x1b[0m возвращает их к начальному состоянию.\n\n';

export function TerminalView({ active }: { active: boolean }) {
  const s = useStore(settings);
  const shell = useMemo(() => practiceShell(), []);
  return (
    <section class={`view view-terminal ${active ? '' : 'is-hidden'}`} aria-hidden={!active}>
      <TermPane shell={shell} showTree={s.showTree} greeting={GREETING} onReady={(c) => registerPractice(c)} />
    </section>
  );
}
