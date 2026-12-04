@echo off
setlocal
cd /d "%~dp0"
node -e "const [m,n]=process.versions.node.split('.').map(Number);process.exit(m>22 || m===22 && n>=13 ? 0 : 1)" >nul 2>&1
if errorlevel 1 goto missing
if not defined SQLITE_PATH set "SQLITE_PATH=%CD%\var\catalog.sqlite"
set "SOURCE_DIR=%CD%\source"
if exist "%SQLITE_PATH%" goto menu
node --env-file-if-exists=.env src/cli.cjs import
if errorlevel 1 goto fail
:menu
echo 1. Open local catalog
echo 2. Update stock
echo 3. Full update
echo 4. Export last full report
echo 5. Exit
echo 6. Check up to 3 missing-price cards
choice /c 123456 /n /m "Select: "
if errorlevel 6 goto cards
if errorlevel 5 exit /b 0
if errorlevel 4 goto report
if errorlevel 3 goto full
if errorlevel 2 goto stock
echo Open http://127.0.0.1:8765/preview/
node --env-file-if-exists=.env src/cli.cjs serve
goto done
:cards
node --env-file-if-exists=.env src/check-cards.cjs
goto done
:report
node --env-file-if-exists=.env src/cli.cjs export-full
goto done
:stock
node --env-file-if-exists=.env src/cli.cjs stock
goto done
:full
node --env-file-if-exists=.env src/cli.cjs full
:done
if errorlevel 1 goto fail
goto menu
:missing
echo Install Node.js 22.13 or newer.
:fail
pause
exit /b 1
