@echo off
rem TreeAI - Windows installer build (one click).
rem Needs Node.js 22 (https://nodejs.org). Run from the project folder.
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js not found. Install Node.js 22 from https://nodejs.org and run this file again.
  pause
  exit /b 1
)
echo [1/4] npm ci ...
call npm ci || goto :err
echo [2/4] npm test ...
call npm test || goto :err
echo [3/4] npm run dist (Windows installer + latest.yml, GitHub Releases publish config) ...
call npm run dist || goto :err
echo [4/4] npm run publish:update (download page in release\ + gh command) ...
call npm run publish:update || goto :err
echo.
echo Done.
echo 1^) GitHub Release - the installer, latest.yml and .blockmap from the "dist" folder:
echo    gh release create v^<version^> --repo Noel-Mtf/treeai --title "TreeAI ^<version^>" --latest dist\latest.yml dist\TreeAI-Setup-*.exe dist\*.blockmap
echo    (the exact command was printed above by publish:update; if the release already exists: gh release upload v^<version^> --repo Noel-Mtf/treeai --clobber ...)
echo 2^) Download page - only the HTML files and version.json in "release":
echo    release\index.html
echo    release\treeai\index.html
echo    release\treeai-updates\index.html
echo    release\treeai-updates\version.json
echo    npx firebase-tools@13 deploy --only hosting --project treeai-app
pause
exit /b 0
:err
echo.
echo Build failed. See the messages above.
pause
exit /b 1
