@echo off
setlocal
if not defined BEDROCK set BEDROCK=%~dp0..\..\gecko\vge\bedrock\host
call "%BEDROCK%\build.cmd" || exit /b 1
call "C:\Program Files\Microsoft Visual Studio\2022\Community\VC\Auxiliary\Build\vcvars64.bat" >nul || exit /b 2
cd /d "%~dp0" || exit /b 3
cl /nologo /EHsc /O2 /guard:cf /std:c++17 /I "%BEDROCK%" host.cpp user32.lib gdi32.lib comdlg32.lib advapi32.lib ws2_32.lib dwmapi.lib bcrypt.lib shell32.lib ole32.lib windowscodecs.lib winhttp.lib dxgi.lib "%BEDROCK%\out\vge_bedrock.lib" /Fe:megabrowser_host.exe /link /SUBSYSTEM:WINDOWS /ENTRY:wmainCRTStartup /GUARD:CF /CETCOMPAT /HIGHENTROPYVA || exit /b 4
copy /y "%BEDROCK%\out\vge_bedrock.dll" "%~dp0" >nul || exit /b 5
if exist "%~dp0fsapp_pack.exe" if exist "%~dp0megabrowser.ico" (
  "%~dp0fsapp_pack.exe" --exe="%~dp0megabrowser_host.exe" --out="%~dp0MegaBrowser.exe" --icon="%~dp0megabrowser.ico" --name="MegaBrowser" --description="MegaBrowser" --company="Vibe Game Engine" --version=0.1.0.0 --copyright="Copyright (c) 2026 Vibe Game Engine" || exit /b 6
)
exit /b 0
