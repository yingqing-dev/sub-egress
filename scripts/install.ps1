param(
  [string]$Directory = (Join-Path $env:LOCALAPPDATA 'sub-egress'),
  [string]$From,
  [switch]$Rollback,
  [switch]$SkipSkill,
  [int]$WaitFor = 0
)
$ErrorActionPreference = 'Stop'
if ($WaitFor) {
  Wait-Process -Id $WaitFor -Timeout 30 -ErrorAction SilentlyContinue
  if (Get-Process -Id $WaitFor -ErrorAction SilentlyContinue) { throw 'Updater is still running' }
}
if ([System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture -ne 'X64') { throw 'Windows x64 required' }
New-Item -ItemType Directory -Force -Path $Directory | Out-Null
$target = Join-Path $Directory 'sub-egress.exe'
$backup = "$target.previous"
$stage = Join-Path $Directory ("stage-" + [guid]::NewGuid() + ".exe")
$asset = 'sub-egress-cli-win32-x64.exe'
$base = 'https://github.com/yingqing-dev/sub-egress/releases/latest/download'
try {
  if ($Rollback) {
    Copy-Item -LiteralPath $backup -Destination $stage
  } else {
    if ($From) {
      $manifest = Get-Content -Raw -LiteralPath (Join-Path $From "$asset.json") | ConvertFrom-Json
      Copy-Item -LiteralPath (Join-Path $From $asset) -Destination $stage
    } else {
      $manifest = Invoke-RestMethod "$base/$asset.json"
      Invoke-WebRequest "$base/$asset" -OutFile $stage
    }
    if ($manifest.asset -ne $asset -or (Get-FileHash -LiteralPath $stage -Algorithm SHA256).Hash -ne $manifest.sha256) { throw 'SHA-256 mismatch' }
    $info = (& $stage version | ConvertFrom-Json).data
    if ($LASTEXITCODE -or $info.edition -ne 'cli' -or $info.version -ne $manifest.version) { throw 'Build mismatch' }
  }
  if (Test-Path -LiteralPath $target) { [IO.File]::Replace($stage, $target, $backup) }
  else { [IO.File]::Move($stage, $target) }
  if (!$Rollback -and !$SkipSkill) {
    & $target skill install
    if ($LASTEXITCODE) {
      if (Test-Path -LiteralPath $backup) { [IO.File]::Replace($backup, $target, $null) }
      throw 'Skill install failed'
    }
  }
  Write-Output "Installed $target"
} finally {
  if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage }
}
