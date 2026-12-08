@echo off
REM Commit everything in this folder and push it to GitHub.
REM Just double-click this file (or run: sync.cmd "my message").
cd /d "%~dp0"

set "MSG=%~1"
if "%MSG%"=="" set "MSG=Update"

git add -A
git diff --cached --quiet
if errorlevel 1 (
  git commit -m "%MSG%"
) else (
  echo Nothing new to commit.
)

git push
echo.
echo Done. History: git log --oneline
pause
