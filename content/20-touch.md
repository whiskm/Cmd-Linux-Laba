---
title: touch
command: touch
section: Создание файла
order: 20
group: core
summary: создать пустой файл или обновить время изменения
---

`touch` создаёт пустой файл. Если файл уже существует, команда не меняет содержимое, а обновляет время изменения.

## Синтаксис

```text
touch [опции] <файл>...
```

## Примеры

```sh
touch new_file.txt
```

Несколько файлов сразу, имена через пробел:

```sh
touch new_file1.txt new_file2.txt new_file3.txt
```

Файл в другом каталоге по полному пути:

```sh
touch /home/student/Documents/new_file.txt
```

Обновить время изменения существующего файла и проверить результат:

```sh
touch Documents/notes.txt
ls -l Documents
```

## Опции

| Опция | Действие |
|---|---|
| `-c`, `--no-create` | не создавать файл, если его нет, только обновить время |

## Типичные ошибки

Каталога в пути нет. `touch` не создаёт каталоги:

```text
touch: cannot touch 'docs/a.txt': No such file or directory
```

Пробел в имени без кавычек создаёт два файла. `touch new file.txt` создаст `new` и `file.txt`.

## Шпаргалка

<!-- cheat -->
```sh
touch file.txt      # создать пустой файл
touch a.txt b.txt   # создать несколько файлов
touch old.txt       # обновить время изменения
```
