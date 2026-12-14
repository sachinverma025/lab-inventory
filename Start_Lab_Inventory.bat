@echo off
setlocal
rem ===========================================================================
rem  Lab Inventory: one-click start on Windows. No Docker, no Postgres, works
rem  offline (data stays in the "data" folder next to this file, SQLite).
rem
rem    Double-click                    -> only this PC     http://localhost:8000
rem    Start_Lab_Inventory_LAN.bat     -> other PCs / phones on the same Wi-Fi too
rem
rem  First run needs internet once (installs Python packages, builds the UI if
rem  needed). After that it starts in a few seconds. To reinstall packages,
rem  delete the folder backend\.venv and run this again.
rem ===========================================================================
cd /d "%~dp0"

set "HOST=127.0.0.1"
if /i "%~1"=="lan" set "HOST=0.0.0.0"
set "PORT=8000"
set "LABINV_DATA_DIR=%~dp0data"
set "VENV_PY=%~dp0backend\.venv\Scripts\python.exe"

rem ---- 1. Python 3.11+ ------------------------------------------------------
set "PY="
where py >nul 2>nul && set "PY=py -3"
if not defined PY where python >nul 2>nul && set "PY=python"
if not defined PY goto :no_python
%PY% -c "import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)" || goto :no_python

rem ---- 2. Python packages, first run only -----------------------------------
rem The marker file is written only after a full successful install, so a
rem half-finished install is retried next time.
if exist "backend\.venv\installed.ok" goto :frontend
echo [setup] Installing Python packages, first run only...
if not exist "%VENV_PY%" %PY% -m venv backend\.venv || goto :fail
"%VENV_PY%" -m pip install --upgrade pip || goto :fail
"%VENV_PY%" -m pip install -r backend\requirements.txt || goto :fail
echo ok> "backend\.venv\installed.ok"

:frontend
rem ---- 3. Built web UI (frontend\dist). Needs Node.js only if it is missing --
if exist "frontend\dist\index.html" goto :start
where npm >nul 2>nul || goto :no_node
echo [setup] Building the web interface, first run only...
pushd frontend
call npm ci || (popd & goto :fail)
call npm run build || (popd & goto :fail)
popd

:start
rem ---- 4. Start the server and open the browser -----------------------------
echo.
echo  Lab Inventory is starting. Keep this window open while you use it.
echo  This PC:  http://localhost:%PORT%
if /i "%HOST%"=="0.0.0.0" call :show_lan
echo  To stop:  close this window or press Ctrl+C.
echo.
rem Open the browser after a few seconds, once the server is up.
start "" /min cmd /c "ping -n 5 127.0.0.1 >nul & start http://localhost:%PORT%/"
cd backend
"%VENV_PY%" -m uvicorn app.main:app --host %HOST% --port %PORT%
echo.
echo  Server stopped.
pause
exit /b 0

:show_lan
echo  Other devices on the same network can open:
for /f "tokens=2 delims=:" %%a in ('ipconfig ^| findstr /c:"IPv4"') do for /f "tokens=*" %%b in ("%%a") do echo            http://%%b:%PORT%
echo  If Windows Firewall asks, allow access on Private networks.
exit /b 0

:no_python
echo.
echo  Python 3.11 or newer was not found.
echo  Install it from https://www.python.org/downloads/ and tick "Add python.exe to PATH",
echo  then run this file again.
pause
exit /b 1

:no_node
echo.
echo  The web interface is not built yet, and Node.js was not found to build it.
echo  Either install Node.js LTS from https://nodejs.org/ and run this again,
echo  or copy a ready "frontend\dist" folder from another PC.
pause
exit /b 1

:fail
echo.
echo  Setup failed. Check your internet connection and the messages above, then try again.
pause
exit /b 1
