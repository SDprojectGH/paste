@echo off
cd /d "%~dp0"
call run.bat
powershell -NoProfile -Command "$w=New-Object -ComObject WScript.Shell; $s=$w.CreateShortcut([Environment]::GetFolderPath('Startup')+'\Paste.lnk'); $s.TargetPath=(Join-Path (Get-Location) '.venv\Scripts\pythonw.exe'); $s.Arguments='"'+(Join-Path (Get-Location) 'main.py')+'"'; $s.WorkingDirectory=(Get-Location).Path; $s.Save()"
pause
