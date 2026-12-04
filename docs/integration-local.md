# SEVER VAPE 0.2 — локальная приёмка единой сборки

Нужны Node.js 24 LTS или совместимый релиз с SQLite Backup API, npm и свободные локальные порты 8766 и 18732. Из линии Node.js 22 подходит 22.16+. Пример рассчитан на Windows PowerShell. Каталог, админ-панель и CommerceML слушают только loopback.

## 1. Проверить ZIP и установить зависимости

Сохраните ZIP и SHA256SUMS в одну папку и откройте в ней PowerShell.

```powershell
$zip = Get-Item -LiteralPath '.\SEVER-VAPE-integration-v02.zip'
$expected = ((Get-Content -Raw -LiteralPath '.\SHA256SUMS').Trim() -split '\s+')[0]
if ((Get-FileHash -LiteralPath $zip.FullName -Algorithm SHA256).Hash -ne $expected) {
  throw 'SHA-256 архива не совпал'
}
$work = Join-Path $HOME ('sever-integration-' + [guid]::NewGuid().ToString('N'))
$code = Join-Path $work 'app'
Expand-Archive -LiteralPath $zip.FullName -DestinationPath $code
Set-Location -LiteralPath $code
node --version
npm.cmd ci
if ($LASTEXITCODE) { throw 'Проверьте установку зависимостей каталога' }
npm.cmd --prefix commerceml ci
if ($LASTEXITCODE) { throw 'Проверьте установку зависимостей CommerceML' }
Write-Host "Путь к сборке для других окон PowerShell: $code"
```

## 2. Создать тестовую SQLite и запустить каталог

В том же PowerShell создайте один синтетический товар и 11 магазинов. Для проверки полного набора используйте только отдельно предоставленный закрытый эталон. Держите состояние в личной папке с ограниченным ACL.

```powershell
$state = New-Item -ItemType Directory -Path (Join-Path $work 'catalog-state')
$env:SQLITE_PATH = Join-Path $state.FullName 'catalog.sqlite'
$env:CATALOG_IMPORT_PATH = Join-Path $state.FullName 'synthetic.json'
$env:SOURCE_DIR = Join-Path $code 'source'
$env:HOST = '127.0.0.1'
$env:PORT = '8766'
$env:SEVER_PROXY_MODE = 'local'
$env:SEVER_MANUAL_SYNC = '0'
@'
const fs = require('node:fs');
const { STORE_ORDER } = require('./src/warehouses.cjs');
const item = { id: 'offline-sample', name: '\u0422\u0435\u0441\u0442\u043e\u0432\u044b\u0439 \u0442\u043e\u0432\u0430\u0440', price: 99, stores: [0],
  stockQuantities: [3, ...Array(10).fill(0)], stockStatus: ['available', ...Array(10).fill('zero')] };
fs.writeFileSync(process.env.CATALOG_IMPORT_PATH, JSON.stringify({
  stores: STORE_ORDER, categories: [{ name: '\u0416\u0438\u0434\u043a\u043e\u0441\u0442\u0438', items: [{ name: '\u0422\u0435\u0441\u0442\u043e\u0432\u0430\u044f \u043b\u0438\u043d\u0435\u0439\u043a\u0430', flavors: [item] }] }]
}), { flag: 'wx', mode: 0o600 });
'@ | node -
if ($LASTEXITCODE) { throw 'Тестовый JSON не создан' }
node src/cli.cjs import
if ($LASTEXITCODE) { throw 'Импорт не завершён' }
node src/cli.cjs admin-init
if ($LASTEXITCODE) { throw 'Администратор не создан' }
node src/cli.cjs serve-admin-write
```

CLI интерактивно запрашивает логин, имя и пароль. Откройте `http://127.0.0.1:8766/admin/` и `http://127.0.0.1:8766/preview/` в новом приватном окне. Войдите в обе части, на витрине подтвердите 18+. Найдите тестовый товар, измените его отображаемое имя, загрузите тестовую фотографию и проверьте историю. После скрытия товара проверьте, что он исчез с витрины. Журнал синхронизации должен оставаться пустым.

## 3. Запустить CommerceML параллельно

Во втором PowerShell задайте путь к распакованной папке app. Команда создаёт случайные реквизиты локального приёмника и отдельный каталог для обмена.

```powershell
$code = Read-Host 'Полный путь к распакованной папке app'
Set-Location -LiteralPath $code
$env:CML_CONFIG = Join-Path (Split-Path -Parent $code) 'receiver-test.json'
@'
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const config = process.env.CML_CONFIG;
fs.writeFileSync(config, JSON.stringify({
  user: 'local-probe', password: crypto.randomBytes(32).toString('base64url'),
  storage: path.join(path.dirname(config), 'commerceml-state')
}), { flag: 'wx', mode: 0o600 });
'@ | node -
if ($LASTEXITCODE) { throw 'Конфигурация приёмника не создана' }
node commerceml/receiver.cjs
```

В третьем PowerShell задайте тот же путь к app и конфигурации, затем отправьте синтетические записи только на loopback:

```powershell
$code = Read-Host 'Полный путь к распакованной папке app'
Set-Location -LiteralPath $code
$env:CML_CONFIG = Join-Path (Split-Path -Parent $code) 'receiver-test.json'
node commerceml/probe.cjs
```

Ожидается сообщение `Synthetic loopback exchange completed (2 XML).` После обмена проверьте, что админ-панель доступна, а имя, фото, стоп-лист и история совпадают с состоянием до обмена. Приём XML не добавляет товаров в каталог.

## 4. Повторить проверки и проверить backup

Из папки app:

```powershell
npm.cmd run test:private
node --test tests/component-integration.cjs
npm.cmd --prefix commerceml test
npm.cmd audit
npm.cmd --prefix commerceml audit
```

Ротацию с ускоренными часами проверяют тесты. В обычном режиме используются 24 часа, 7 суток и проверка каждые 15 минут. Для ручной копии работающего каталога задайте SQLITE_PATH из шага 2 и SEVER_BACKUP_DIR в закрытой папке отдельно от app. Выполните `npm.cmd run db:backup`. После проверки остановите оба процесса через Ctrl+C. Посмотрите инструкции по анализу и восстановлению сессий и развёртыванию отдельно. [CommerceML](../commerceml/UPDATE-RETENTION-VPS.md) · [Резервирование](backup-windows.md) · [Развёртывание](private-deployment.md)
