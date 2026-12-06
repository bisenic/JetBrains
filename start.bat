@echo off
rem Syntax Brawl: one-click start for booth staff (Windows).
rem Installs dependencies if needed, builds, then opens the big screen. The screen starts the game server
rem itself and stops it when you close the game. Extra arguments go to the screen, e.g.  start.bat --windowed
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install Node 22 or newer from https://nodejs.org and run this again.
  goto fail
)
where pnpm >nul 2>nul
if errorlevel 1 (
  echo pnpm is not installed. Run:  npm i -g pnpm   and then run this again.
  goto fail
)

if not exist node_modules (
  echo Installing dependencies, first run only...
  call pnpm i --frozen-lockfile
  if errorlevel 1 goto fail
)

echo Building...
call pnpm build
if errorlevel 1 goto fail

rem The public join link (phones on any network, mobile data too) needs cloudflared. One download, first run only.
rem Without it the game still starts: the QR then only works for phones on the same network.
if not exist "tools\cloudflared.exe" (
  where cloudflared >nul 2>nul
  if errorlevel 1 (
    echo Getting cloudflared for the public join link, first run only...
    call pnpm tunnel:install
  )
)

rem The exported screen if there is one, else Godot itself on the project.
if exist "dist\screen\SyntaxBrawl.exe" (
  start "" "dist\screen\SyntaxBrawl.exe" -- %*
  goto done
)
set "GODOT=%GODOT_BIN%"
if not defined GODOT (
  for /f "delims=" %%G in ('where godot 2^>nul') do if not defined GODOT set "GODOT=%%G"
)
if not defined GODOT (
  echo Godot 4 was not found. Put it on the PATH as "godot" or set GODOT_BIN to the Godot .exe.
  goto fail
)
rem cmd /c with doubled outer quotes: the only quoting that survives a Godot that is a .cmd and a path with spaces.
start "Syntax Brawl" /min cmd /c ""%GODOT%" --path "%~dp0apps\screen" -- %*"

:done
echo.
echo The big screen is starting. It starts the game server and shows the QR code for the phones.
echo Operator panel: http://localhost:3000/admin
echo Close the game window to stop everything.
timeout /t 6 >nul
exit /b 0

:fail
echo.
echo Could not start. Read the message above.
pause
exit /b 1
