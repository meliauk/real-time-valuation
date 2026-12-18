@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
where python >nul 2>&1
if errorlevel 1 (
  echo 找不到 Python，请在配置好项目的电脑上运行。
  pause
  exit /b 2
)
python -X utf8 -B scripts\sync_status.py
set "result=%errorlevel%"
echo.
pause
exit /b %result%
