@echo off
title Legion_Network — Supervision IT & Reseau (Ctrl+C pour fermer)
cd /d "%~dp0backend"
".venv\Scripts\python.exe" -m app.desktop
