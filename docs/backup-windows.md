# Ручная приёмка резервного копирования в Windows

Нужны PowerShell и Node.js с SQLite Backup API. Для серии Node.js 22 минимальная версия — 22.16.0. Сборка проверена на Linux с Node.js 24.22.3. Выполняйте тест на новой базе и локальном диске NTFS.

## 1. Подготовить изолированное окружение

Сохраните ZIP и SHA256SUMS в одну папку и откройте в ней PowerShell.

```powershell
$ErrorActionPreference = 'Stop'
$zip = Get-Item -LiteralPath '.\SEVER-VAPE-backup-v02.zip'
$sha = ((Get-Content -Raw -LiteralPath '.\SHA256SUMS').Trim() -split '\s+')[0]
if ((Get-FileHash -LiteralPath $zip.FullName -Algorithm SHA256).Hash -ne $sha) { throw 'SHA-256 не совпал' }
$testRoot = Join-Path $HOME ('sever-backup-test-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $testRoot | Out-Null
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
icacls $testRoot /inheritance:r /grant:r "*${sid}:(OI)(CI)F"
if ($LASTEXITCODE) { throw 'Проверьте права тестовой папки' }
$testApp = Join-Path $testRoot 'app'
Expand-Archive -LiteralPath $zip.FullName -DestinationPath $testApp
Set-Location -LiteralPath $testApp
$env:SQLITE_PATH = Join-Path $testRoot 'state\catalog.sqlite'
$env:SEVER_BACKUP_DIR = Join-Path $testRoot 'backups'
$env:SOURCE_DIR = Join-Path $testApp 'source'
$env:HOST = '127.0.0.1'
$env:PORT = '8766'
$env:SEVER_MANUAL_SYNC = '0'
node -e "if(typeof require('node:sqlite').backup!=='function')process.exit(1);console.log(process.version)"
if ($LASTEXITCODE) { throw 'Требуется Node.js с SQLite Backup API' }
npm.cmd ci
if ($LASTEXITCODE) { throw 'npm ci завершился ошибкой' }
node src/cli.cjs import
if ($LASTEXITCODE) { throw 'Импорт завершился ошибкой' }
node src/cli.cjs admin-init
if ($LASTEXITCODE) { throw 'Инициализация аккаунта завершилась ошибкой' }
node src/import-admin-photos.cjs --bundled
if ($LASTEXITCODE) { throw 'Привязка фото завершилась ошибкой' }
Write-Host $testRoot
node src/cli.cjs serve-admin-write
```

Команда admin-init запрашивает пароль скрытым вводом. Сохраните путь testRoot для второго окна PowerShell. Если порт 8766 занят, задайте другой локальный порт.

## 2. Создать и проверить копию при работающем каталоге

Откройте http://127.0.0.1:8766/admin/ и http://127.0.0.1:8766/preview/ . Войдите в обеих вкладках. Запишите ID и текущее имя видимого товара с фотографией.

В другом окне PowerShell:

```powershell
$testRoot = Read-Host 'Полный путь sever-backup-test'
Set-Location -LiteralPath (Join-Path $testRoot 'app')
$env:SQLITE_PATH = Join-Path $testRoot 'state\catalog.sqlite'
$env:SEVER_BACKUP_DIR = Join-Path $testRoot 'backups'
node src/backup-cli.cjs create
if ($LASTEXITCODE) { throw 'Копирование завершилось ошибкой' }
$bundle = (Get-ChildItem -LiteralPath $env:SEVER_BACKUP_DIR -Directory -Filter 'daily-*' |
  Sort-Object Name -Descending | Select-Object -First 1).FullName
node src/backup-cli.cjs verify $bundle
if ($LASTEXITCODE) { throw 'Копия не прошла проверку' }
```

Проверьте, что каталог продолжает открываться. Измените имя выбранного товара в админ-панели. Для отрицательного теста попробуйте следующую команду сейчас, пока сервер запущен. При вводе RESTORE ожидается отказ из-за занятой базы.

```powershell
node src/backup-cli.cjs restore $bundle
```

## 3. Выполнить пробное восстановление

Остановите сервер через Ctrl+C. Закройте сторонние программы, открывшие тестовую SQLite, в том числе графические SQLite-редакторы. В окне с bundle повторите команду restore и введите RESTORE. CLI напечатает идентификатор страховочной копии safety-… . Перед восстановлением более старых данных учтите возможный возврат старых паролей и разрешений.

Проверьте размер и состояние восстановленной базы:

```powershell
node -e "const db=new (require('node:sqlite').DatabaseSync)(process.env.SQLITE_PATH,{readOnly:true});for(const t of ['catalog_product','catalog_store','catalog_stock','admin_session'])console.log(t,db.prepare('SELECT count(*) n FROM '+t).get().n);console.log(db.prepare('PRAGMA integrity_check').get().integrity_check,db.prepare('PRAGMA foreign_key_check').all().length);db.close()"
```

Ожидаются 6114 товаров, 11 магазинов, 67 254 строки остатков, 0 сессий, ok и 0 нарушений FK. Запустите serve-admin-write в первом окне повторно. Старые вкладки должны снова запросить вход. После авторизации проверьте прежнее имя и фото. При необходимости вернуть состояние непосредственно перед пробой остановите процессы и повторите restore, передав путь к нужной страховочной папке. Откат также отзывает сессии.

Для воспроизведения автотестов используйте `npm.cmd test` и `npm.cmd audit` в папке приложения.
