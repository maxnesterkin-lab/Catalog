# Точечное обновление и откат приёмника CommerceML

Выполнять в согласованное окно без текущей выгрузки. Публичный адрес остаётся `https://api.skada.pro/commerceml`, внутренний — `http://127.0.0.1:18732/exchange`. Конфигурация Caddy, DNS, хранилище SQLite и настройки Saby не меняются.

## 1. Проверка сборки

Передайте ZIP и `SHA256SUMS` в отдельную папку оператора. Из неё выполните:

```bash
set -e
umask 077
sha256sum -c SHA256SUMS
stage=$(mktemp -d)
unzip -q SEVER-VAPE-CommerceML-retention-v02.zip -d "$stage"
node --version
node --check "$stage/commerceml/receiver.cjs"
node --check "$stage/commerceml/retention.cjs"
systemctl list-units --all --type=service | grep -Ei 'commerce|cml'
read -r -p 'Имя работающего сервиса: ' unit
sudo systemctl show "$unit" -p Transient -p User -p Group -p WorkingDirectory -p ExecStart
read -r -p 'Абсолютный путь действующего receiver.cjs: ' receiver
cmp "$stage/commerceml/xml.cjs" "$(dirname "$receiver")/xml.cjs"
```

Минимальная версия Node.js — 22.13. Сохраните действующую команду `systemd-run` для временного сервиса или исходные параметры постоянного unit. Используйте тот же системный аккаунт, закрытый файл `CML_CONFIG`, путь к Node.js, параметры изоляции и рабочую директорию. Значения реквизитов из конфигурации не выводите. До остановки проверьте, что приёмник использует версию limits и что команда запуска доступна для восстановления.

## 2. Остановка, замена и запуск

```bash
retention="$(dirname "$receiver")/retention.cjs"
backup="$receiver.before-retention.$(date -u +%Y%m%dT%H%M%SZ)"
sudo test ! -e "$backup"
sudo test ! -e "$retention"
sudo test ! -e "$receiver.next"
sudo test ! -e "$retention.next"
sudo cp -p -- "$receiver" "$backup"
sudo cp -p -- "$receiver" "$receiver.next"
sudo cp -p -- "$receiver" "$retention.next"
sudo tee "$receiver.next" < "$stage/commerceml/receiver.cjs" >/dev/null
sudo tee "$retention.next" < "$stage/commerceml/retention.cjs" >/dev/null
sudo cmp -- "$stage/commerceml/receiver.cjs" "$receiver.next"
sudo cmp -- "$stage/commerceml/retention.cjs" "$retention.next"
sudo systemctl stop "$unit"
if sudo ss -H -ltn 'sport = :18732' | grep -q .; then
  printf '%s\n' 'Порт 18732 ещё занят. Замена остановлена.' >&2
  exit 1
fi
sudo mv -T -- "$retention.next" "$retention"
sudo mv -T -- "$receiver.next" "$receiver"
printf 'Копия прежнего файла: %s\n' "$backup"
```

Перед заменой убедитесь, что строка LISTEN для 18732 исчезла и процесс приёмника завершился. Эти условия нужны и при откате. Поднимите постоянный сервис через `systemctl start` либо пересоздайте временный прежней командой `systemd-run`. При изменении настроек ротации внесите переменные в один источник конфигурации. Для временного сервиса допускается `--setenv=CML_ROTATION_MINUTES=15` перед командой запуска Node.js. Для тестовой выгрузки можно сохранить согласованное значение `CML_MAX_SESSIONS=512`.

```bash
read -r -p 'Имя запущенного сервиса: ' unit
sudo systemctl is-active "$unit"
sudo journalctl -u "$unit" -n 25 --no-pager
curl -sS --max-time 10 -o /dev/null -w '%{http_code}\n'   'http://127.0.0.1:18732/exchange?type=catalog&mode=checkauth'
```

Ожидается HTTP 401 без реквизитов. Запрос учитывается как одна неверная попытка. Через один интервал проверьте запись журнала с `type=rotation`, полями `freeBytes`, `archiveBytes` и `result`. В штатном состоянии `result.failed=0`. Если место подходит к пределу или фактический размер архива перестал расти при наличии закрытых сессий, проверьте `warning` и `result.skippedForCapacity`. Самостоятельно очищать содержательные архивы по возрасту нельзя.

## 3. Восстановление архивной сессии

Остановите приёмник и проверьте отсутствие процесса. Под системным аккаунтом приёмника создайте приватную папку с правами 0700 вне хранилища и HTTP-корня. Укажите её существующий путь и новый дочерний путь, который будет создан командой.

```bash
read -r -p 'Абсолютный путь хранилища из CML_CONFIG: ' storage
read -r -p 'ID архивной сессии: ' session
read -r -p 'Абсолютный путь новой папки в приватном каталоге: ' restored
node "$(dirname "$receiver")/retention.cjs" restore "$storage" "$session" "$restored"
node "$(dirname "$receiver")/analyze.cjs" "$restored/$session" "$restored-analysis"
```

После восстановления архив остаётся на месте. Результат анализатора находится рядом с восстановленной папкой. После аварии удаляйте оставшийся файл `.running` только после проверки, что сервис остановлен, PID из файла проверен и в этом хранилище не работает ни приёмник, ни восстановление. Не удаляйте манифесты и файлы сессий. Следующая ротация повторит незавершённое архивирование.

## 4. Откат

Остановите приёмник и сохраните `.archive` с исходными правами. Если архивация ещё не началась, можно сразу вернуть предыдущий файл и исходную команду запуска. Если были перенесены сессии, сначала подготовьте приватные проверенные копии через команду восстановления. Для возврата прежнего учёта просканируйте квоту и число сессий старой версии, проверьте отсутствие коллизий ID, после чего поместите восстановленные каталоги сессий в основное хранилище при остановленном приёмнике. Исходные архивы сохраните. Если они не помещаются в лимиты прежней версии, оставьте приёмник остановленным до согласования отдельного хранилища. Старая версия игнорирует скрытую папку `.archive` и не учитывает её объём.

```bash
sudo test -f "$backup"
sudo test ! -e "$receiver.next"
sudo cp -p -- "$backup" "$receiver.next"
sudo mv -T -- "$receiver.next" "$receiver"
```

Возобновите работу исходной командой запуска с прежними параметрами. Проверьте активность unit и однократный ответ 401 без реквизитов. При перезапуске токены обмена в памяти отзываются. Перед возобновлением реальной выгрузки убедитесь, что прежние файлы и манифесты доступны.

[Документация systemd-run](https://www.freedesktop.org/software/systemd/man/latest/systemd-run.html)
