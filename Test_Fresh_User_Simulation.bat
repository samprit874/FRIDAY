@echo off
title FRIDAY — Fresh User Simulation Test
echo ========================================================
echo   TESTING FRIDAY AS A BRAND NEW USER (100%% ISOLATED)
echo   - Runs with a blank profile, zero memories, and Setup Wizard
echo ========================================================
echo.

set TEST_PROFILE=%TEMP%\friday_test_fresh_user_%RANDOM%
mkdir "%TEST_PROFILE%" >nul 2>&1

echo Starting FRIDAY from "%~dp0" with isolated sandbox data...
start "" "%~dp0FRIDAY.exe" --user-data-dir="%TEST_PROFILE%"

echo.
echo [DONE] FRIDAY launched in a clean isolated test sandbox!
pause
