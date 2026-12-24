@echo off
rem Installs what is missing, builds the interface and starts mtgDB.
cd /d "%~dp0"

if not exist backend\.venv\Scripts\python.exe (
  echo Creating the Python environment...
  python -m venv backend\.venv || goto :error
)
backend\.venv\Scripts\python -m pip install --quiet --disable-pip-version-check -r backend\requirements.txt || goto :error

pushd frontend
if not exist node_modules (
  echo Installing the interface libraries...
  call npm ci || goto :error
)
call npm run build || goto :error
popd

echo.
echo mtgDB is at http://localhost:8000  (press Ctrl+C here to stop it)
if not defined MTGDB_NO_BROWSER start "" http://localhost:8000
cd backend
.venv\Scripts\python -m uvicorn app.main:app --port 8000 --no-access-log
exit /b

:error
echo.
echo mtgDB could not start. The reason is in the messages above.
pause
exit /b 1
