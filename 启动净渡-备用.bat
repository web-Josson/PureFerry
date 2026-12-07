@echo off
chcp 65001 >nul
title PureFerry
cd /d "%~dp0"

echo.
echo   ============================================
echo      净渡 PureFerry - 备用启动器
echo   ============================================
echo.

REM ==== 架构检测 ====
if /i not "%PROCESSOR_ARCHITECTURE%"=="AMD64" (
  if /i not "%PROCESSOR_ARCHITEW6432%"=="AMD64" (
    echo   [错误] 检测到非 64 位系统: %PROCESSOR_ARCHITECTURE%
    echo.
    echo   净渡需要 64 位 Windows（Win10 / Win11 主流版本均为 64 位）
    echo   32 位系统或 ARM 设备无法运行本程序。
    echo.
    pause
    exit /b 1
  )
)

REM ==== 文件完整性检测 ====
if not exist "runtime\node.exe" (
  echo   [错误] 缺少 runtime\node.exe
  echo   请完整解压压缩包，不要单独复制文件。
  pause
  exit /b 1
)
if not exist "core\mihomo.exe" (
  echo   [错误] 缺少 core\mihomo.exe
  pause
  exit /b 1
)
if not exist "server.js" (
  echo   [错误] 缺少 server.js
  pause
  exit /b 1
)

REM ==== 查找空闲端口 ====
set WEBPORT=17890
:CHECKWEB
netstat -ano -p TCP 2>nul | findstr ":%WEBPORT% " >nul
if not errorlevel 1 (
  set /a WEBPORT+=1
  if %WEBPORT% GTR 17950 (
    echo   [错误] 找不到空闲界面端口
    pause
    exit /b 1
  )
  goto CHECKWEB
)

set MIXPORT=7890
:CHECKMIX
netstat -ano -p TCP 2>nul | findstr ":%MIXPORT% " >nul
if not errorlevel 1 (
  set /a MIXPORT+=1
  if %MIXPORT% GTR 7950 (
    echo   [错误] 找不到空闲代理端口
    pause
    exit /b 1
  )
  goto CHECKMIX
)

echo   界面端口: %WEBPORT%
echo   代理端口: %MIXPORT%
echo.

REM ==== 写端口文件 ====
if not exist "user-data" mkdir "user-data"
echo {"webPort":%WEBPORT%,"mixPort":%MIXPORT%}> "user-data\ports.json"

REM ==== 设置系统代理 ====
reg add "HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings" /v ProxyServer /t REG_SZ /d 127.0.0.1:%MIXPORT% /f >nul 2>&1
reg add "HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings" /v ProxyEnable /t REG_DWORD /d 1 /f >nul 2>&1
echo   系统代理: 127.0.0.1:%MIXPORT%

REM ==== 启动后端服务（隐藏） ====
start "" /B "runtime\node.exe" "server.js" %WEBPORT% %MIXPORT%

REM ==== 等待服务就绪 ====
set TRY=0
:WAIT
timeout /t 1 /nobreak >nul
set /a TRY+=1
powershell -NoProfile -Command "try{(Invoke-WebRequest -Uri 'http://127.0.0.1:%WEBPORT%/api/status' -TimeoutSec 2 -UseBasicParsing).StatusCode}catch{exit 1}" >nul 2>&1
if errorlevel 1 (
  if %TRY% LSS 20 goto WAIT
  echo   [错误] 服务启动失败，请查看 user-data\app.log
  pause
  exit /b 1
)

echo   服务已就绪
echo   正在打开界面...
echo.

REM ==== 打开应用窗口 ====
set EDGE=
if exist "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" set EDGE=C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe
if not defined EDGE if exist "C:\Program Files\Microsoft\Edge\Application\msedge.exe" set EDGE=C:\Program Files\Microsoft\Edge\Application\msedge.exe
if not defined EDGE if exist "C:\Program Files\Google\Chrome\Application\chrome.exe" set EDGE=C:\Program Files\Google\Chrome\Application\chrome.exe
if not defined EDGE if exist "C:\Program Files (x86)\Google\Chrome\Application\chrome.exe" set EDGE=C:\Program Files (x86)\Google\Chrome\Application\chrome.exe

if not defined EDGE (
  echo   [错误] 未找到 Edge 或 Chrome 浏览器
  pause
  exit /b 1
)

start "" "%EDGE%" --app=http://127.0.0.1:%WEBPORT% --user-data-dir="%~dp0appdata" --window-size=1000,800 --no-first-run --no-default-browser-check --disable-background-networking --disable-component-update --disable-features=Translate,DefaultBrowserSetting,msEdgeUpdate --disable-sync --force-dark-mode --enable-features=WebUIDarkMode

exit
