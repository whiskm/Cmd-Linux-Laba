import type { Command, CommandGroup } from '../shell';
import { dateString } from '../util';

export const clear: Command = {
  name: 'clear',
  group: 'service',
  summary: 'очистить экран (Ctrl+L)',
  usage: 'Usage: clear\nClear the terminal screen.',
  run(ctx) {
    ctx.sh.io.clear();
    return 0;
  },
};

export const history: Command = {
  name: 'history',
  group: 'service',
  summary: 'показать историю команд (-c очистить)',
  usage: 'history: history [-c] [n]\n    Display the command history list with line numbers.\n    -c   clear the history list',
  run(ctx) {
    const sh = ctx.sh;
    if (ctx.args[0] === '-c') {
      sh.history = [];
      return 0;
    }
    const n = ctx.args[0] ? parseInt(ctx.args[0], 10) : sh.history.length;
    if (Number.isNaN(n)) return ctx.err(`bash: history: ${ctx.args[0]}: numeric argument required\n`), 1;
    const start = Math.max(sh.history.length - n, 0);
    sh.history.slice(start).forEach((h, i) => ctx.out(`${String(start + i + 1).padStart(5)}  ${h}\n`));
    return 0;
  },
};

const GROUP_TITLE: Record<CommandGroup, string> = {
  core: 'Команды из методички',
  extra: 'Дополнительные команды',
  service: 'Служебные команды',
};

export const help: Command = {
  name: 'help',
  group: 'service',
  summary: 'список команд',
  usage: 'help: help\n    Show the list of available commands.',
  run(ctx) {
    const cmds = ctx.sh.available().filter((c) => c.name !== 'vi');
    for (const g of ['core', 'extra', 'service'] as CommandGroup[]) {
      const list = cmds.filter((c) => c.group === g);
      if (!list.length) continue;
      ctx.out(`\x1b[1m${GROUP_TITLE[g]}:\x1b[0m\n`);
      for (const c of list) ctx.out(`  \x1b[1;33m${c.name.padEnd(8)}\x1b[0m ${c.summary}\n`);
      ctx.out('\n');
    }
    ctx.out('Справка по команде: man <команда> или <команда> --help.\n');
    ctx.out('Клавиши: Tab дополняет имя, стрелки листают историю, Ctrl+C прерывает, Ctrl+L очищает экран.\n');
    return 0;
  },
};

export const man: Command = {
  name: 'man',
  group: 'service',
  summary: 'статья методички о команде',
  usage: 'Usage: man COMMAND\nShow the manual page for COMMAND.',
  run(ctx) {
    const name = ctx.args.find((a) => !a.startsWith('-'));
    if (!name) return ctx.err("What manual page do you want?\nFor example, try 'man man'.\n"), 1;
    const c = ctx.sh.commands.get(name);
    const text = c && ctx.sh.has(name) ? ctx.sh.manual?.(c.name === 'vi' ? 'vim' : c.name) : null;
    if (!text) return ctx.err(`No manual entry for ${name}\n`), 16;
    ctx.out(text);
    return 0;
  },
};

export const whoami: Command = {
  name: 'whoami',
  group: 'service',
  summary: 'имя текущего пользователя',
  usage: 'Usage: whoami\nPrint the user name.',
  run(ctx) {
    ctx.out(ctx.sh.user + '\n');
    return 0;
  },
};

export const hostname: Command = {
  name: 'hostname',
  group: 'service',
  summary: 'имя компьютера',
  usage: 'Usage: hostname\nShow the system host name.',
  run(ctx) {
    ctx.out(ctx.sh.host + '\n');
    return 0;
  },
};

export const date: Command = {
  name: 'date',
  group: 'service',
  summary: 'текущие дата и время',
  usage: 'Usage: date\nDisplay the current time.',
  run(ctx) {
    ctx.out(dateString() + '\n');
    return 0;
  },
};

export const reset: Command = {
  name: 'reset',
  group: 'service',
  summary: 'вернуть файлы и каталоги в начальное состояние',
  usage: 'Usage: reset [-y]\nRestore the emulator file system to its initial state.',
  async run(ctx) {
    if (!ctx.args.includes('-y')) {
      const a = await ctx.sh.io.readLine('Вернуть файлы и каталоги в начальное состояние? [y/N] ');
      if (!/^y(es)?$|^д(а)?$/i.test((a ?? '').trim())) return ctx.out('Отменено.\n'), 1;
    }
    ctx.sh.onReset?.();
    ctx.out('Файловая система восстановлена.\n');
    return 0;
  },
};
