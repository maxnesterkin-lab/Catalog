# Обновление приёмника CommerceML на VPS

Установите обновление в согласованное окно между выгрузками. Пакет предназначен для уже установленного dev/commerceml-auth-fix-v02. Из архива устанавливается только receiver.cjs. Используются прежний системный сервис, установленный Node.js, зависимости, техническая конфигурация и закрытое хранилище сессий.

## 1. Проверить пакет и определить путь

Передайте ZIP и SHA256SUMS в домашнюю папку своего SSH-пользователя. Начните в каталоге, где находятся оба файла:

```bash
set -e
umask 077
sha256sum -c SHA256SUMS
stage=$(mktemp -d)
unzip -q SEVER-VAPE-CommerceML-session-fix-v02.zip -d "$stage"
systemctl list-units --type=service --all | grep -Ei 'commerce|cml'
read -r -p 'Фактическое имя сервиса CommerceML: ' unit
sudo systemctl show "$unit" -p FragmentPath -p WorkingDirectory -p ExecStart
read -r -p 'Абсолютный путь действующего receiver.cjs: ' receiver
test -f "$receiver"
cmp "$stage/commerceml/xml.cjs" "$(dirname "$receiver")/xml.cjs"
node --check "$stage/commerceml/receiver.cjs"
```

Сверьте SHA-256 с отчётом и убедитесь, что выбран именно сервис и файл приёмника. Если ExecStart указывает относительный путь к файлу, определите абсолютный путь относительно WorkingDirectory. При отличии xml.cjs остановитесь и проверьте ревизию установленной сборки.

## 2. Заменить один файл и перезапустить сервис

Используйте тот же shell. Путь прежней версии сохранится в backup. Открытые ранее токены теряют силу при перезапуске процесса, сохранённые файлы сессий остаются на диске.

```bash
backup="$receiver.before-session-fix.$(date -u +%Y%m%dT%H%M%SZ)"
temporary="$receiver.session-fix.next"
sudo test ! -e "$backup"
sudo test ! -e "$temporary"
sudo cp -p -- "$receiver" "$backup"
sudo cp -p -- "$receiver" "$temporary"
sudo tee "$temporary" < "$stage/commerceml/receiver.cjs" >/dev/null
sudo cmp -- "$temporary" "$stage/commerceml/receiver.cjs"
since=$(date -Iseconds)
sudo systemctl stop "$unit"
sudo mv -fT -- "$temporary" "$receiver"
sudo systemctl start "$unit"
sudo systemctl is-active "$unit"
sudo journalctl -u "$unit" --since "$since" --no-pager -n 25
```

Ожидается active и сообщение о слушателе 127.0.0.1:18732. При ошибке запуска переходите к откату. Если shell завершился из-за set -e, откройте новый shell и укажите фактические сохранённые значения unit, receiver, backup и temporary. Сохраните путь backup до окончания приёмки.

## 3. Проверить без запуска выгрузки Saby

Команды выводят только HTTP-статусы:

```bash
for endpoint in 'http://127.0.0.1:18732/exchange' 'https://api.skada.pro/commerceml'; do
  status=$(curl --silent --show-error --max-time 10 --output /dev/null --write-out '%{http_code}' \
    "$endpoint?type=catalog&mode=checkauth")
  printf 'HTTP %s\n' "$status"
  test "$status" = 401
done
sudo journalctl -u "$unit" --since "$since" --no-pager -n 25
```

Журнал должен показать checkauth со статусом 401 и причиной authentication. Две проверки учитываются в общем лимите неверных попыток. Публичный путь остаётся /commerceml. Прямой вызов процесса использует его внутренний путь /exchange.

Реальную проверку с Saby проводите только в отдельно согласованное окно. Если первая сессия снова передаст четыре файла, зафиксируйте их имена, размеры и HTTP-статусы, затем дождитесь следующего checkauth. При успешной ротации журнал покажет imported-session-closed, предыдущий манифест обновится до rotated-after-import, а init следующей сессии будет выполнен с новым токеном. Сохраните отчёты отдельно по каталогам сессий. Наблюдайте за статусами, не прикладывая токены, заголовки авторизации и содержимое реальных файлов.

## 4. Откат receiver.cjs

```bash
sudo test -f "$backup"
sudo systemctl stop "$unit"
sudo cp -p -- "$backup" "$temporary"
sudo mv -fT -- "$temporary" "$receiver"
sudo systemctl start "$unit"
sudo systemctl is-active "$unit"
```

Откат повторно завершает открытые сессии процесса. Прежний приёмник при запуске учитывает каталоги и файлы, в том числе с манифестами rotated-after-import. Сохранённые сессии и файлы остаются доступны автономному анализатору.
