<#
  确认 GitHub Pages 上的 vault.json 已经和仓库里的一致（推送后网站更新通常需要 30 秒到 2 分钟）。

  用法: powershell -ExecutionPolicy Bypass -File D:\workshop\private-vault\tools\verify-live.ps1 [-TimeoutSec 300]
  最后一行固定输出:  RESULT {"status":"live"|"timeout"|"error", ...}
  退出码: 0 = 已上线；1 = 超时或出错
#>
param([int]$TimeoutSec = 300, [string]$Url = 'https://ryanwang688.github.io/private-vault/vault.json')
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
function Write-Result($obj) { Write-Host ('RESULT ' + ($obj | ConvertTo-Json -Compress)) }
try {
  $want = (Get-Content -LiteralPath (Join-Path $repo 'vault.json') -Raw -Encoding UTF8 | ConvertFrom-Json).saved
  $deadline = (Get-Date).AddSeconds($TimeoutSec)
  $got = $null
  do {
    try {
      $resp = Invoke-WebRequest -Uri "$Url`?t=$([guid]::NewGuid().ToString('N'))" -UseBasicParsing -TimeoutSec 20
      $got = ([Text.Encoding]::UTF8.GetString($resp.RawContentStream.ToArray()) | ConvertFrom-Json).saved
    } catch { $got = $null }
    if ($got -eq $want) {
      Write-Host "网站已更新到最新版本（保存时间 $want）。"
      Write-Result @{ status = 'live'; saved = $want }
      exit 0
    }
    Start-Sleep -Seconds 10
  } while ((Get-Date) -lt $deadline)
  Write-Host "等待超时：仓库是 $want，网站上是 $got。GitHub Pages 可能还在部署，稍后再运行一次。"
  Write-Result @{ status = 'timeout'; want = $want; live = $got }
  exit 1
} catch {
  Write-Result @{ status = 'error'; error = $_.Exception.Message }
  exit 1
}
