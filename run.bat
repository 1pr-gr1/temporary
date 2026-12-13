@echo off
setlocal
set "APP_DIR=%~dp0"

if not exist "%APP_DIR%server.py" (
    echo ERROR: Cannot find server.py in "%APP_DIR%".
    pause
    exit /b 1
)

if not exist "%APP_DIR%places.json" (
    echo ERROR: Cannot find places.json in "%APP_DIR%".
    echo Put places.json next to run.bat and server.py, then try again.
    pause
    exit /b 1
)

where python >nul 2>nul
if errorlevel 1 (
    echo ERROR: Python was not found. Install Python or run the packaged EXE instead.
    pause
    exit /b 1
)

pushd "%APP_DIR%"
python "%APP_DIR%server.py" %*
set "EXIT_CODE=%ERRORLEVEL%"
popd

if not "%EXIT_CODE%"=="0" (
    echo The map server exited with code %EXIT_CODE%.
)
pause
exit /b %EXIT_CODE%