---
title: head
command: head
section: Дополнительные команды
order: 54
group: extra
summary: показать первые строки файла
---

`head` выводит начало файла, по умолчанию первые 10 строк.

```sh
head system.log
head -n 3 system.log
head -3 system.log
```

`-n 3` и `-3` означают одно и то же: первые 3 строки.

## Шпаргалка

<!-- cheat -->
```sh
head -n 5 f.txt     # первые 5 строк
```
