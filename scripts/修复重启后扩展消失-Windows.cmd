@echo off
setlocal
chcp 65001 >nul
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0prepare-fixed-id.ps1"
set "result=%errorlevel%"
echo.
echo 按任意键关闭窗口。
pause >nul
exit /b %result%
