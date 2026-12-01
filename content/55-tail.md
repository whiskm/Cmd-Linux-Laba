---
title: tail
command: tail
section: Дополнительные команды
order: 55
group: extra
summary: показать последние строки файла
---

`tail` выводит конец файла, по умолчанию последние 10 строк. Удобно смотреть свежие записи в журнале.

```sh
tail system.log
tail -n 2 system.log
tail -n +3 system.log
```

`-n +3` выводит всё, начиная с третьей строки.

## Шпаргалка

<!-- cheat -->
```sh
tail -n 5 f.txt     # последние 5 строк
```
