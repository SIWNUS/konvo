@echo off
rem Konvo demo launcher.  Usage: run.cmd [start^|stop^|reset^|status^|logs]
setlocal
cd /d "%~dp0"
if not defined KONVO_DISTRO set "KONVO_DISTRO=Ubuntu"
set "DEMO_MODE=1"
set "LABEL=com.konvo.project=konvo"

set "ACTION=%~1"
if not defined ACTION set "ACTION=start"
for %%A in (start stop reset status logs) do if /i "%ACTION%"=="%%A" goto :docker
echo Usage: run.cmd [start^|stop^|reset^|status^|logs]
exit /b 1

:docker
rem Use Docker on Windows if it works, otherwise the Docker inside WSL.
set "DOCKER=docker"
set "HOLD=pause"
docker info >nul 2>&1
if not errorlevel 1 goto :ready
set "DOCKER=wsl -d %KONVO_DISTRO% --exec docker"
rem WSL shuts down when nothing is using it, so wait for the key press inside WSL.
set HOLD=wsl -d %KONVO_DISTRO% --exec bash -c "read -rsn1"
set "WSLENV=DEMO_MODE/u:%WSLENV%"
%DOCKER% info >nul 2>&1
if not errorlevel 1 goto :ready
echo Docker is not available. Install Docker Desktop, or Docker inside the WSL distro "%KONVO_DISTRO%".
goto :fail

:ready
rem Docker reads the database password from .env. The first time, add a random one.
findstr /b /c:"POSTGRES_PASSWORD=" .env >nul 2>&1
if not errorlevel 1 goto :%ACTION%
powershell -NoProfile -Command "$b = New-Object byte[] 24; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); $p = [Convert]::ToBase64String($b).TrimEnd('=').Replace('+','-').Replace('/','_'); Add-Content -Path '.env' -Encoding ascii -Value ([Environment]::NewLine + 'POSTGRES_PASSWORD=' + $p)"
if errorlevel 1 goto :fail
goto :%ACTION%

:start
echo Building Konvo (the first run takes a few minutes)...
set "STEP=starting the containers"
%DOCKER% compose up -d --build --remove-orphans --wait --wait-timeout 300
if errorlevel 1 goto :startfailed
set "STEP=seeding the demo data"
%DOCKER% compose exec -T backend python manage.py seed_demo
if errorlevel 1 goto :startfailed
%DOCKER% image prune -f --filter label=%LABEL%
echo.
echo   Konvo   http://localhost:8080   (sign in as maya@demo.konvo.local, code 000000)
echo   Emails  http://localhost:8025
echo.
echo Keep this window open. Press any key to stop Konvo (your data is kept).
start "" http://localhost:8080
%HOLD%
goto :stop

:stop
%DOCKER% compose down --remove-orphans
if errorlevel 1 goto :fail
exit /b 0

:reset
echo This permanently deletes the Konvo database, uploaded files and images.
set "ANSWER="
set /p "ANSWER=Type yes to continue: "
if /i not "%ANSWER%"=="yes" exit /b 1
%DOCKER% compose down -v --remove-orphans
if errorlevel 1 goto :fail
%DOCKER% image rm -f konvo-backend konvo-web
%DOCKER% image prune -f --filter label=%LABEL%
exit /b 0

:status
%DOCKER% compose ps -a
exit /b

:logs
%DOCKER% compose logs -f --tail 100
exit /b

:startfailed
%DOCKER% compose logs --tail 60
echo.
echo FAILED while %STEP%.
%DOCKER% compose down --remove-orphans

:fail
echo.
echo Konvo did not complete. See the messages above.
pause
exit /b 1
