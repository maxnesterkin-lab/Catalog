# Ручная приёмка сетевого режима в Windows

Проверка начинается с новой тестовой базы. Нужен Node.js 24 LTS или совместимый Node.js с node:sqlite. Если будете проверять резервное копирование в серии Node.js 22, используйте 22.16 или новее. Тест ниже не обращается к Saby.

## 1. Проверить ZIP и запустить локальный режим

Сохраните ZIP и SHA256SUMS в одну папку и откройте в ней PowerShell.

```powershell
$ErrorActionPreference = 'Stop'
$zip = Get-Item -LiteralPath '.\SEVER-VAPE-network-security-v02.zip'
$expected = ((Get-Content -Raw -LiteralPath '.\SHA256SUMS').Trim() -split '\s+')[0]
if ((Get-FileHash -LiteralPath $zip.FullName -Algorithm SHA256).Hash -ne $expected) { throw 'SHA-256 не совпал' }
$testRoot = Join-Path $HOME ('sever-network-test-' + [guid]::NewGuid().ToString('N'))
Expand-Archive -LiteralPath $zip.FullName -DestinationPath $testRoot
Set-Location -LiteralPath $testRoot
$env:SQLITE_PATH = Join-Path $testRoot 'var\catalog-test.sqlite'
$env:SOURCE_DIR = Join-Path $testRoot 'source'
$env:HOST = '127.0.0.1'
$env:PORT = '8766'
$env:SEVER_PROXY_MODE = 'local'
$env:SEVER_MANUAL_SYNC = '0'
npm.cmd ci
if ($LASTEXITCODE) { throw 'npm ci завершился ошибкой' }
node src/cli.cjs import
if ($LASTEXITCODE) { throw 'Импорт завершился ошибкой' }
node src/cli.cjs admin-init
if ($LASTEXITCODE) { throw 'Не удалось создать тестовый аккаунт' }
Write-Host $testRoot
node src/cli.cjs serve-admin-write
```

CLI запрашивает пароль скрытым вводом. Сохраните путь к тестовой папке. Откройте http://127.0.0.1:8766/admin/ и войдите. Затем в том же браузере откройте http://127.0.0.1:8766/preview/ . Подтверждение 18+ должно отображаться на входе. Нажмите «Выйти» в каталоге, после чего ожидается его собственная форма входа. Административная вкладка остаётся авторизованной. Проверьте вход в каталог и повторный экран 18+.

В отдельном приватном окне проверьте HTTP 401 на http://127.0.0.1:8766/api/catalog/v1/catalog и 404 на http://127.0.0.1:8766/source/data.json . На Windows TCP-слушатель порта 8766 должен иметь LocalAddress 127.0.0.1.

## 2. Проверить HTTPS через локальный Caddy

Используйте установленный Caddy 2 и локально доверенный тестовый сертификат на два DNS-имени. Пример настроен на catalog.sever.test и admin.sever.test. Настройте разрешение обоих имён на 127.0.0.1 только в тестовой среде Windows и проверьте SAN сертификата. Порт 8443 должен быть свободен. Первая консоль — приложение, вторая — Caddy.

Остановите приложение через Ctrl+C. В первой консоли задайте параметры и получите временный файл Caddy в тестовой папке. Постоянные секреты для этой приёмки не используются.

```powershell
$env:SEVER_PROXY_MODE = 'caddy'
$env:SEVER_CATALOG_ORIGIN = 'https://catalog.sever.test:8443'
$env:SEVER_ADMIN_ORIGIN = 'https://admin.sever.test:8443'
$env:SEVER_PROXY_KEY = node -p "require('node:crypto').randomBytes(32).toString('hex')"
$env:SEVER_CATALOG_NETWORKS = '127.0.0.1/32 ::1/128'
$env:SEVER_ADMIN_NETWORKS = '127.0.0.1/32 ::1/128'
$cert = (Read-Host 'Путь к тестовому PEM-сертификату').Replace('\','/')
$key = (Read-Host 'Путь к тестовому PEM-ключу').Replace('\','/')
$sites = Get-Content -Raw -LiteralPath '.\deploy\caddy\sever-v02.caddy'
$sites = $sites -replace '(?m)^(\{\$SEVER_(CATALOG|ADMIN)_ORIGIN\} \{)$',('$1' + "`n    bind 127.0.0.1`n    tls `"$cert`" `"$key`"")
$caddyfile = Join-Path $testRoot 'Caddyfile.acceptance'
$global = "{`n admin off`n auto_https disable_redirects`n persist_config off`n}`n"
[IO.File]::WriteAllText($caddyfile,$global + $sites)
$env:XDG_DATA_HOME = Join-Path $testRoot 'caddy-data'
$env:XDG_CONFIG_HOME = Join-Path $testRoot 'caddy-config'
Start-Process -FilePath 'caddy' -ArgumentList ('run --config "' + $caddyfile + '" --adapter caddyfile') -WorkingDirectory $testRoot
node src/cli.cjs serve-admin-write
```

При первом запуске дождитесь обоих процессов. Если сертификат или ключ не читаются, окно Caddy покажет ошибку. Для этой проверки не используйте отключение валидации сертификата в браузере.

| Действие | Ожидается |
| --- | --- |
| Открыть https://admin.sever.test:8443/ и войти, затем открыть https://catalog.sever.test:8443/ | Открываются разные формы входа. После входа в каталог появляется подтверждение 18+. |
| Проверить cookies через браузер | Имена с префиксом __Host-, атрибуты Secure, HttpOnly, SameSite=Strict, Path=/, без Domain. У каждого домена своя сессия. |
| Нажать «Выйти» на витрине | Форма входа каталога, GET клиентского API даёт 401, административная вкладка продолжает работать. |
| Открыть http://127.0.0.1:8766/preview/ при режиме caddy | HTTP 403. Вход доступен через HTTPS-сайт. |
| Открыть на каталожном домене /api/admin/v1/products | HTTP 404. |
| Проверить /catalog.sqlite, /catalog.sqlite-wal, /catalog.sqlite-shm, /backups/catalog.sqlite, /source/data.json, /.env и /commerceml/import.xml на обоих доменах | HTTP 404. После входа /data.json на витрине даёт только каталог без точных количеств. |

Остановите оба тестовых процесса через Ctrl+C в их окнах. Верните только тестовые изменения разрешения имён и доверия сертификату. Для прогона автотестов в папке сборки используйте `npm.cmd test` и `npm.cmd audit`.
