$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$BackendDir = Join-Path $Root "backend"

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "  Legion_Network — Supervision IT/Reseau" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "Interface Web : http://127.0.0.1:8000" -ForegroundColor Green
Write-Host "API Docs      : http://127.0.0.1:8000/docs" -ForegroundColor Green
Write-Host ""

Set-Location $BackendDir
$venvPython = Join-Path $BackendDir ".venv\Scripts\python.exe"
if (Test-Path $venvPython) {
    & $venvPython -m uvicorn app.main:app --host 127.0.0.1 --port 8000
} else {
    uv run uvicorn app.main:app --host 127.0.0.1 --port 8000
}
