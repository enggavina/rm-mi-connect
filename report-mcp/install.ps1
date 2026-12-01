param(
  [string]$Templates,
  [string]$Output
)
$ErrorActionPreference = 'Stop'
$venv = Join-Path $PSScriptRoot '.venv'
$python = Join-Path $venv 'Scripts/python.exe'
if (-not (Test-Path -LiteralPath $python)) {
  & py -3.12 -m venv $venv
  if ($LASTEXITCODE -ne 0) { throw 'Instale o Python 3.12 para Windows.' }
}
& $python -m pip install -r (Join-Path $PSScriptRoot 'requirements.txt')
if ($LASTEXITCODE -ne 0) { throw 'Falha ao instalar as dependências do MCP.' }
$arguments = @('mcp', 'add', 'em_relatorios', '--env', 'PYTHONUTF8=1')
if ($Templates) { $arguments += @('--env', "EM_REPORTS_TEMPLATES=$Templates") }
if ($Output) { $arguments += @('--env', "EM_REPORTS_OUTPUT=$Output") }
$arguments += @('--', $python, (Join-Path $PSScriptRoot 'server.py'))
& codex @arguments
if ($LASTEXITCODE -ne 0) { throw 'Não foi possível registrar o MCP no Codex.' }
