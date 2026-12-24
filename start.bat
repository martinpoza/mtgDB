@echo off
rem Installs what is missing, builds the interface and starts mtgDB.
cd /d "%~dp0"
if not defined MTGDB_PORT set MTGDB_PORT=8000

if not exist backend\.venv\Scripts\python.exe (
  echo Creating the Python environment...
  python -m venv backend\.venv || goto :error
)
backend\.venv\Scripts\python -m pip install --quiet --disable-pip-version-check -r backend\requirements.txt || goto :error

pushd frontend
rem Install again only when the list of libraries has changed.
fc /b package-lock.json node_modules\.mtgdb-lock >nul 2>&1
if errorlevel 1 (
  echo Installing the interface libraries...
  call npm ci || goto :error
  copy /y package-lock.json node_modules\.mtgdb-lock >nul
)
call npm run build || goto :error
popd

rem An mtgDB that is still open would keep answering with the old version.
powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort %MTGDB_PORT% -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Get-CimInstance Win32_Process -Filter ('ProcessId=' + $_.OwningProcess) } | Where-Object CommandLine -like '*app.main:app*' | ForEach-Object { Write-Host 'Closing the mtgDB that was already open...'; Stop-Process -Id $_.ProcessId -Force; Start-Sleep 1 }"

echo.
echo mtgDB is at http://localhost:%MTGDB_PORT%  (press Ctrl+C here to stop it)
if not defined MTGDB_NO_BROWSER start "" http://localhost:%MTGDB_PORT%
cd backend
.venv\Scripts\python -m uvicorn app.main:app --port %MTGDB_PORT% --no-access-log
exit /b

:error
echo.
echo mtgDB could not start. The reason is in the messages above.
pause
exit /b 1
