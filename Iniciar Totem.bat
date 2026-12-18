@echo off
setlocal
cd /d "%~dp0"
set "FOF_LAUNCHER=%~f0"
if not exist "Totem Fof Donuts.lnk" (
  powershell -NoProfile -Command "$root = (Get-Location).Path; $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $root 'Totem Fof Donuts.lnk')); $shortcut.TargetPath = $env:FOF_LAUNCHER; $shortcut.WorkingDirectory = $root; $shortcut.IconLocation = (Join-Path $root 'Totem.ico') + ',0'; $shortcut.Description = 'Iniciar o sistema Fof Donuts'; $shortcut.Save()"
)
if /i "%~1"=="--atalho" exit /b
start "" /b node --env-file-if-exists=.env abrir-navegador.mjs
call npm start
if errorlevel 1 pause
