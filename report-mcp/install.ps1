param(
  [string]$Templates,
  [string]$Output,
  [ValidateSet('Codex', 'ClaudeCode')]
  [string[]]$Client = @('Codex')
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
$environment = @('--env', 'PYTHONUTF8=1')
if ($Templates) { $environment += @('--env', "EM_REPORTS_TEMPLATES=$Templates") }
if ($Output) { $environment += @('--env', "EM_REPORTS_OUTPUT=$Output") }
$launcher = @('--', $python, (Join-Path $PSScriptRoot 'server.py'))
foreach ($target in ($Client | Select-Object -Unique)) {
  if ($target -eq 'Codex') {
    $command = Get-Command codex -ErrorAction Stop
    $arguments = @('mcp', 'add', 'em_relatorios') + $environment + $launcher
  } else {
    $command = Get-Command claude -ErrorAction Stop
    $arguments = @('mcp', 'add', '--transport', 'stdio', '--scope', 'user', 'em_relatorios') + $environment + $launcher
  }
  & $command @arguments
  if ($LASTEXITCODE -ne 0) { throw "Não foi possível registrar o MCP em $target." }
}
