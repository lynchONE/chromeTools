@echo off
setlocal
chcp 65001 >nul
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-win.ps1"
set "installExitCode=%errorlevel%"
echo.
echo 按任意键关闭窗口。
pause >nul
exit /b %installExitCode%
