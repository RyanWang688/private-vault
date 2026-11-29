<#
  把网站导出的同步包 (vault-sync-*.zip / vault-backup-*.zip) 应用到这个仓库，并推送到 GitHub。
  完整流程说明见仓库根目录的 AGENTS.md。

  用法（PowerShell）:
    # 指定同步包
    powershell -ExecutionPolicy Bypass -File D:\workshop\private-vault\tools\apply-sync.ps1 "D:\chrome下载\vault-sync-20261118-1200.zip"
    # 自动使用下载文件夹里最新的同步包
    powershell -ExecutionPolicy Bypass -File D:\workshop\private-vault\tools\apply-sync.ps1 -Latest
    # 只检查不修改
    powershell -ExecutionPolicy Bypass -File D:\workshop\private-vault\tools\apply-sync.ps1 -Latest -DryRun

  它会:
    1. 检查同步包里只有 vault.json / manifest.json / blobs/<编号>.bin，且 vault.json 是加密格式
    2. 拒绝比仓库现有版本更旧的同步包（防止回退），除非加 -Force
    3. 先从 GitHub 拉取最新提交（只快进），再覆盖 vault.json、加入新的 blobs/*.bin
    4. 删除已不再被 manifest 引用的 blobs/*.bin（对应网站上删掉的文件）
    5. 只提交 vault.json 和 blobs/，然后推送

  最后一行固定输出:  RESULT {"status":"...", ...}   （JSON，方便 agent 判断）
  退出码: 0 = 成功或无变化；1 = 出错（RESULT 里有 error 字段）
#>
param(
  [string]$ZipPath,
  [switch]$Latest,
  [string]$DownloadDir = 'D:\chrome下载',
  [switch]$DryRun,
  [switch]$Force
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
Add-Type -AssemblyName System.IO.Compression.FileSystem

function Write-Result($obj) { Write-Host ('RESULT ' + ($obj | ConvertTo-Json -Compress)) }
function Get-Git {
  $g = Get-ChildItem "$env:LOCALAPPDATA\GitHubDesktop\app-*\resources\app\git\cmd\git.exe" -ErrorAction SilentlyContinue |
    Sort-Object { [version]($_.FullName -replace '.*app-([\d.]+).*', '$1') } -Descending | Select-Object -First 1
  if ($g) { return $g.FullName }
  return 'git'
}

try {
  if ($Latest) {
    $pick = Get-ChildItem -LiteralPath $DownloadDir -File -ErrorAction Stop |
      Where-Object { $_.Name -match '^vault-(sync|backup)-.*\.zip$' } |
      Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if (-not $pick) { throw "在 $DownloadDir 里没有找到 vault-sync-*.zip 或 vault-backup-*.zip" }
    $ZipPath = $pick.FullName
  }
  if (-not $ZipPath) { throw '请提供同步包路径，或使用 -Latest' }
  if (-not (Test-Path -LiteralPath $ZipPath)) { throw "找不到同步包: $ZipPath" }
  $ZipPath = (Resolve-Path -LiteralPath $ZipPath).Path
  Write-Host "同步包: $ZipPath"

  $git = Get-Git
  $zip = [IO.Compression.ZipFile]::OpenRead($ZipPath)
  try {
    # ---- 1. 校验内容 ----
    $names = @($zip.Entries | ForEach-Object FullName)
    foreach ($n in $names) {
      if ($n -notmatch '^(vault\.json|manifest\.json|blobs/[A-Za-z0-9]{6,40}\.bin)$') { throw "同步包里有意外的文件: $n（未做任何修改）" }
    }
    if ($names -notcontains 'vault.json') { throw '同步包里没有 vault.json' }
    $r = New-Object IO.StreamReader($zip.GetEntry('vault.json').Open(), [Text.Encoding]::UTF8)
    $vjText = $r.ReadToEnd(); $r.Close()
    $vj = $vjText | ConvertFrom-Json
    if ($vj.v -ne 2 -or -not $vj.ct -or -not $vj.iv -or -not $vj.salt -or -not $vj.kid) { throw 'vault.json 不是加密格式（未做任何修改）' }
    $manifest = $null
    if ($names -contains 'manifest.json') {
      $r2 = New-Object IO.StreamReader($zip.GetEntry('manifest.json').Open(), [Text.Encoding]::UTF8)
      $manifest = $r2.ReadToEnd() | ConvertFrom-Json; $r2.Close()
    }
    $blobEntries = @($zip.Entries | Where-Object { $_.FullName -like 'blobs/*' })

    # ---- 2. 先与 GitHub 对齐（只快进），再比较新旧 ----
    if (-not $DryRun) {
      & $git -C $repo pull -q --ff-only origin main
      if ($LASTEXITCODE -ne 0) { throw '从 GitHub 拉取失败（可能是网络问题，或本地有未推送的冲突提交）。未做任何修改。' }
    }
    $repoVault = Join-Path $repo 'vault.json'
    $oldSaved = $null
    if (Test-Path $repoVault) { $oldSaved = (Get-Content -LiteralPath $repoVault -Raw -Encoding UTF8 | ConvertFrom-Json).saved }
    $newSaved = $vj.saved
    if ($oldSaved -and $newSaved -and ([datetime]$newSaved -lt [datetime]$oldSaved) -and -not $Force) {
      throw "同步包比仓库里的版本旧（同步包 $newSaved，仓库 $oldSaved）。为防止回退已停止；确认要回退请加 -Force。"
    }

    # ---- 3. 计算变化 ----
    $blobDir = Join-Path $repo 'blobs'
    $existing = @{}
    if (Test-Path $blobDir) { Get-ChildItem $blobDir -Filter *.bin | ForEach-Object { $existing[$_.Name] = $true } }
    $toAdd = @($blobEntries | Where-Object { -not $existing.ContainsKey($_.Name) })
    $toRemove = @()
    $missing = @()
    if ($manifest -and $manifest.blobs) {
      $keep = @{}; foreach ($id in $manifest.blobs) { $keep["$id.bin"] = $true }
      $toRemove = @($existing.Keys | Where-Object { -not $keep.ContainsKey($_) })
      $inZip = @{}; foreach ($e in $blobEntries) { $inZip[$e.Name] = $true }
      $missing = @($manifest.blobs | Where-Object { -not $existing.ContainsKey("$_.bin") -and -not $inZip.ContainsKey("$_.bin") })
    }

    if ($DryRun) {
      Write-Result @{ status = 'dry-run'; zip = $ZipPath; saved = $newSaved; repoSaved = $oldSaved; add = $toAdd.Count; remove = $toRemove.Count; missing = $missing.Count }
      exit 0
    }

    # ---- 4. 写入 ----
    if (-not (Test-Path $blobDir)) { New-Item -ItemType Directory $blobDir | Out-Null }
    [IO.File]::WriteAllText($repoVault, $vjText, (New-Object Text.UTF8Encoding $false))
    foreach ($e in $blobEntries) { [IO.Compression.ZipFileExtensions]::ExtractToFile($e, (Join-Path $blobDir $e.Name), $true) }
    foreach ($n in $toRemove) { Remove-Item -LiteralPath (Join-Path $blobDir $n) }
  } finally { $zip.Dispose() }

  # ---- 5. 只提交 vault.json 和 blobs/ ----
  & $git -C $repo -c core.autocrlf=false add -A -- vault.json blobs
  & $git -C $repo diff --cached --quiet -- vault.json blobs
  if ($LASTEXITCODE -eq 0) {
    Write-Host '仓库里已经是这个版本，没有需要提交的变化。'
    Write-Result @{ status = 'no-change'; zip = $ZipPath; saved = $newSaved; add = 0; remove = 0; missing = $missing.Count }
    exit 0
  }
  & $git -C $repo commit -q -m "Sync vault: +$($toAdd.Count) files, -$($toRemove.Count) files" -- vault.json blobs
  if ($LASTEXITCODE -ne 0) { throw 'git commit 失败' }
  $commit = (& $git -C $repo rev-parse --short HEAD).Trim()
  & $git -C $repo push -q origin main
  if ($LASTEXITCODE -ne 0) { throw "已在本地提交 $commit，但推送到 GitHub 失败。检查网络或 GitHub 登录后，在 GitHub Desktop 里点 Push。" }

  if ($missing.Count) { Write-Warning "仓库里还缺 $($missing.Count) 个文件。请在网站“设置 → 同步与备份 → 完整备份”导出后，再运行一次本脚本。" }
  Write-Host "完成：更新 vault.json，新增 $($toAdd.Count) 个文件，删除 $($toRemove.Count) 个文件，已推送到 GitHub（$commit）。"
  Write-Result @{ status = 'pushed'; zip = $ZipPath; saved = $newSaved; commit = $commit; add = $toAdd.Count; remove = $toRemove.Count; missing = $missing.Count }
  exit 0
} catch {
  Write-Host "出错：$($_.Exception.Message)"
  Write-Result @{ status = 'error'; error = $_.Exception.Message; zip = $ZipPath }
  exit 1
}
