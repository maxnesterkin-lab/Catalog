# SEVER VAPE · тестовый приёмник CommerceML

Приёмник сохраняет оригинальные байты выгрузки и проверяет XML. Это отдельное приложение на Node.js со своим lock-файлом зависимостей. Запускается только командой оператора и слушает 127.0.0.1:18732. Для локального испытания нужны установленный Node.js (от 22.13), npm и доступ к реестру npm при установке. Данные и техническая учётная запись располагаются в профиле пользователя. Для первого реального обмена используйте [инструкцию VPS](VPS.md).

## Локальный запуск в Windows PowerShell

Скачайте ZIP и сопутствующий файл SHA-256 в одну папку. Выполните в этой папке:

```powershell
$zip = Get-Item -LiteralPath .\SEVER-VAPE-CommerceML-stage1.zip
$expected = ((Get-Content .\SHA256SUMS -Raw).Trim() -split '\s+')[0]
if ((Get-FileHash $zip.FullName -Algorithm SHA256).Hash -ne $expected) { throw 'Ошибка SHA-256' }
$install = Join-Path $HOME ("sever-cml-stage1-" + (Get-Date -Format yyyyMMdd-HHmmss))
Expand-Archive -LiteralPath $zip.FullName -DestinationPath $install
Set-Location (Join-Path $install 'commerceml')
node --version
npm ci --ignore-scripts
if ($LASTEXITCODE) { throw 'npm ci' }
npm test
if ($LASTEXITCODE) { throw 'npm test' }
```

Создайте реквизиты один раз под своей учётной записью Windows. Используйте личный диск NTFS. Утилита создаёт уникальные логин и пароль и сохраняет их в config.json. Сохраните путь к папке с приложением для второго окна PowerShell.

```powershell
$private = Join-Path $HOME '.sever-cml-test'
New-Item -ItemType Directory -Force $private | Out-Null
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
icacls $private /inheritance:r /grant:r "*${sid}:(OI)(CI)F"
if ($LASTEXITCODE) { throw 'ACL' }
node setup.cjs
if ($LASTEXITCODE) { throw 'Проверьте, создавалась ли конфигурация ранее' }
$env:CML_CONFIG = Join-Path $private 'config.json'
node receiver.cjs
```

Ожидаемый адрес в первом окне — `127.0.0.1:18732/exchange`. Откройте второе окно **в каталоге приложения** и выполните:

```powershell
$env:CML_CONFIG = Join-Path $HOME '.sever-cml-test/config.json'
node probe.cjs
if ($LASTEXITCODE) { throw 'Локальный обмен прерван' }
$root = (Get-Content -Raw $env:CML_CONFIG | ConvertFrom-Json).storage
$session = Get-ChildItem -LiteralPath $root -Directory | Sort-Object CreationTimeUtc -Descending | Select-Object -First 1
$out = Join-Path (Split-Path $root) ("report-" + $session.Name)
node --max-old-space-size=160 analyze.cjs $session.FullName $out
if ($LASTEXITCODE) { throw 'Отчёт не сформирован' }
Get-Content -Raw (Join-Path $out 'summary.json')
```

Для этой пары синтетических файлов ожидаются 2 товара, 3 записи предложений, 1 вариант с явным признаком, 4 складские строки. Для остановки нажмите Ctrl+C в первом окне.

## Локальный запуск в Linux

В новой директории распакуйте ZIP и перейдите в commerceml. Следующие команды выполняет обычный пользователь.

```bash
set -e
umask 077
npm ci --ignore-scripts
npm test
node setup.cjs
export CML_CONFIG="$HOME/.sever-cml-test/config.json"
node receiver.cjs
```

Во втором терминале перейдите в ту же директорию и выполните:

```bash
set -e
export CML_CONFIG="$HOME/.sever-cml-test/config.json"
node probe.cjs
session=$(ls -1td "$HOME"/.sever-cml-test/sessions/*/ | head -1)
node --max-old-space-size=160 analyze.cjs "$session" "$HOME/.sever-cml-test/report-$(basename "$session")"
```

После повторного запуска используйте существующий CML_CONFIG. Повторный запуск setup.cjs на прежнем файле останавливается.

## Чтение результата

* В закрытом каталоге сессии manifest.json связывает исходные имена и размеры с файлами в files/. Имена объектов на диске — SHA-256 **имени**. Байты остаются исходными. Флаг imported означает успешную проверку XML. Статус offline-only означает, что самостоятельный разбор подтвердил XML без вызова import клиентом. Код incomplete-invalid-or-unsupported отмечает обрыв, ошибку XML, кодировку или ресурсный предел. Неоднозначные повторы пропускаются. Изображения только сохраняются. Анализ следует выполнять после последнего запроса, желательно с остановленным приёмником.
* summary.json содержит версии схем по файлам, охват, цены, типы сущностей, распределение остатков и признаки режима. declaredScope отражает объявление в XML (full, changes, mixed, unknown). Даже явный full сам по себе не подтверждает полноту ассортимента.
* records.jsonl содержит товары, предложения, исходные ID, группы, цены с валютой и ID типа, справочники складов, точные количества, суммарное количество при наличии и наблюдаемые признаки скрытия/удаления. Одно предложение может иметь тот же ID, что товар. variantOffers считает записи предложений с составным ID через # или узлом характеристик. Число уникальных ID дано отдельно. Неизвестные особенности реальной схемы можно исследовать в сохранённом оригинале.
* В warehouses учитываются явно переданные положительные, нулевые, отрицательные, пустые и некорректные количества. absentRows — число различных ID товаров и предложений выгрузки, для которых отсутствует строка этого склада. Это метрика покрытия данного набора ID, включая отдельный ID родителя, если он выгружен. Агрегированное количество не распределяется по складам. Склады могут отсутствовать и в самом справочнике.
* issues.jsonl содержит пустые и повторные ID внутри вида сущности, неразрешённые ссылки на категории, склады и типы цен, повторные складские строки. В частичной выгрузке ссылка может указывать в ранее переданный справочник.
* Необязательный третий аргумент анализатора — путь к **копии** data.json Alpha 8 с полями categories[].items[].flavors[].id. Сравнение посимвольное, включая ведущие нули и суффикс варианта. Совпадения считаются кандидатами, а несовпавшие ID перечисляются. Названия не используются для связывания. Для отчёта достаточно JSON, доступ к рабочей БД не нужен.
* Контроль Alpha 8 указан в controlAlpha8 как отдельная база сравнения. 5991 подтверждённая цена, 122 предыдущие цены и 1 резервная цена — статусы Retail. Наличие цены CommerceML ещё не определяет такой статус. У «SI Орликовой» известен только Retail ID 299. Сохраните наблюдаемый CommerceML ID отдельно и подтвердите соответствие с Артёмом.
