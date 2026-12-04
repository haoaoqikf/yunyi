param(
  [Parameter(Mandatory=$true)][string]$Installer,
  [string]$Python='.venv/Scripts/python.exe',
  [string]$Evidence=('.tools/agent-installed-'+(Get-Date -Format 'yyyyMMdd-HHmmssfff'))
)
$ErrorActionPreference='Stop'
$setup=(Resolve-Path $Installer).Path
if(Test-Path $Evidence){throw '证据目录必须不存在。'}
$run=New-Item -ItemType Directory $Evidence
$install=Join-Path $run.FullName 'install'
$record=@{ installer=$setup; sha256=(Get-FileHash $setup -Algorithm SHA256).Hash.ToLower(); install=$install }
try{
  Start-Process -FilePath $setup -ArgumentList @('/S',("/D="+$install)) -Wait | Out-Null
  # NSIS 安装器是 GUI 子进程，PowerShell 拿不到退出码；以落盘结果为准。
  $exe=Join-Path $install 'yunyi-e2e.exe'
  for($i=0;$i -lt 120 -and !(Test-Path $exe);$i++){ Start-Sleep -Milliseconds 250 }
  if(!(Test-Path $exe)){throw '安装未在 30 秒内完成'}
  if(!(Test-Path (Join-Path $install 'core/yunyi-core.exe'))){throw '安装目录中缺少伴随核心'}
  $record.installed=@(Get-Item $exe).VersionInfo.FileVersion
  & (Join-Path $PSScriptRoot 'verify-agent-desktop.ps1') -Binary $exe -Python $Python `
    -Evidence (Join-Path $run.FullName 'run')
  if($LASTEXITCODE){throw '安装版全局授权验收失败'}
  $record.run=(Join-Path $run.FullName 'run')
}finally{
  $uninstall=Join-Path $install 'uninstall.exe'
  if(Test-Path $uninstall){
    Start-Process -FilePath $uninstall -ArgumentList '/S' -Wait | Out-Null
    for($i=0;$i -lt 120 -and (Test-Path (Join-Path $install 'yunyi-e2e.exe'));$i++){ Start-Sleep -Milliseconds 250 }
    $record.installExistsAfter=(Test-Path (Join-Path $install 'yunyi-e2e.exe'))
  }
  $record | ConvertTo-Json | Set-Content -Encoding utf8 (Join-Path $run.FullName 'install.json')
}
Write-Output ('安装版全局授权验收完成，证据：'+$run.FullName)
