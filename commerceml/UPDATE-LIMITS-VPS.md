# Обновление лимита сессий CommerceML на VPS

Обновление предназначено для установленного dev/commerceml-session-fix-v02. Заменяется только receiver.cjs. Публичный путь остаётся https://api.skada.pro/commerceml, внутренний адрес — http://127.0.0.1:18732/exchange.

## Подготовка

В согласованное окно, когда обмен не идёт, передайте ZIP и SHA256SUMS в домашнюю папку оператора. Проверьте сумму по релизному отчёту и распакуйте в отдельный каталог.

```bash
set -e
umask 077
sha256sum -c SHA256SUMS
stage=$(mktemp -d)
unzip -q SEVER-VAPE-CommerceML-limits-v02.zip -d "$stage"
node --check "$stage/commerceml/receiver.cjs"
systemctl list-units --all --type=service | grep -Ei 'commerce|cml'
read -r -p 'Имя работающего временного сервиса: ' unit
sudo systemctl show "$unit" -p Transient -p User -p Group -p WorkingDirectory -p ExecStart
read -r -p 'Абсолютный путь действующего receiver.cjs: ' receiver
cmp "$stage/commerceml/xml.cjs" "$(dirname "$receiver")/xml.cjs"
```

До остановки сохраните проверенную исходную команду systemd-run и её свойства. Нужны пользователь, группа при наличии, рабочий каталог, путь к Node, путь CML_CONFIG и действующие защитные параметры. Используйте тот же закрытый CML_CONFIG и хранилище. Содержимое файла конфигурации в командную строку не переносите. Если прежняя команда неизвестна, восстановите её по утверждённой процедуре запуска до остановки.

## Замена и запуск временного сервиса

```bash
backup="$receiver.before-limits.$(date -u +%Y%m%dT%H%M%SZ)"
temporary="$receiver.limits.next"
sudo test ! -e "$backup"
sudo test ! -e "$temporary"
sudo cp -p -- "$receiver" "$backup"
sudo cp -p -- "$receiver" "$temporary"
sudo tee "$temporary" < "$stage/commerceml/receiver.cjs" >/dev/null
sudo cmp -- "$stage/commerceml/receiver.cjs" "$temporary"
sudo systemctl stop "$unit"
sudo mv -fT -- "$temporary" "$receiver"
```

У временного сервиса после остановки может исчезнуть unit. Создайте его заново прежней командой systemd-run. Для повторной тестовой выгрузки добавьте **перед путём к Node** один аргумент `--setenv=CML_MAX_SESSIONS=512`. Если прежняя команда сохраняла эту переменную другим способом, используйте один источник значения. Сохраните прочие флаги, включая CML_CONFIG. Для временного запуска можно использовать новое свободное имя unit, если systemd ещё удерживает старое имя. На порту 18732 должен работать один экземпляр.

Ожидаемая строка нового журнала содержит `session limit: 512`. После тестового окна повторите согласованную процедуру запуска без CML_MAX_SESSIONS, чтобы вернуть 64, либо с явно выбранным разрешённым значением. Допустимы целые десятичные значения от 1 до 512 без пробелов и ведущих нулей. Пустая переменная считается ошибкой настройки.

В новом shell задайте фактическое имя запущенного сервиса и проверьте состояние:

```bash
read -r -p 'Имя нового временного сервиса: ' unit
sudo systemctl is-active "$unit"
sudo journalctl -u "$unit" -n 25 --no-pager
curl -sS --max-time 10 -o /dev/null -w '%{http_code}\n' \
  'http://127.0.0.1:18732/exchange?type=catalog&mode=checkauth'
```

Без реквизитов ожидается 401. Такое обращение учитывается как одна неверная попытка. Уже сохранённые каталоги каждого состояния входят в лимит после перезапуска, поэтому фактически доступное число новых сессий может быть меньше 512. Если после возврата к 64 архив больше этого значения, новые входы получат 507, пока число каталогов не уменьшится. Отдельная квота архива 256 МиБ может сработать раньше. Архивируйте закрытые сессии из закрытого хранилища только при остановленном приёмнике. Реальную выгрузку выполняйте отдельно в согласованное окно.

## Откат

Остановите новый экземпляр, верните копию receiver.cjs через временный файл в том же каталоге и восстановите исходную команду systemd-run, убрав CML_MAX_SESSIONS. Если shell завершился, используйте сохранённые фактические пути backup и receiver.

```bash
sudo test -f "$backup"
sudo systemctl stop "$unit"
sudo cp -p -- "$backup" "$temporary"
sudo mv -fT -- "$temporary" "$receiver"
```

Перезапуск отзывает токены в памяти, а сохранённые файлы и манифесты остаются доступны автономному анализатору. При возврате старой версии её прежний предел 64 применяется ко всему сохранённому архиву.

[Документация systemd-run](https://www.freedesktop.org/software/systemd/man/latest/systemd-run.html)
