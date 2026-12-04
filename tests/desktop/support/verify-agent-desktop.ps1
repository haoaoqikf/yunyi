param(
  [Parameter(Mandatory=$true)][string]$Binary,
  [string]$Python='.venv/Scripts/python.exe',
  [string]$Evidence=('.tools/agent-'+(Get-Date -Format 'yyyyMMdd-HHmmssfff'))
)
$ErrorActionPreference='Stop'
$exe=(Resolve-Path $Binary).Path
if((Split-Path $exe -Leaf) -ne 'yunyi-e2e.exe'){throw '仅允许专用 yunyi-e2e.exe，不操作日常窗口。'}
$pythonExe=(Resolve-Path $Python).Path
if(Test-Path $Evidence){throw '证据目录必须不存在。'}
$run=New-Item -ItemType Directory $Evidence
$dataDir=Join-Path $run.FullName 'data'
$work=Join-Path $run.FullName 'work'
New-Item -ItemType Directory $work | Out-Null
Set-Content -Path (Join-Path $work '说明.txt') -Value '验收用说明文件。' -Encoding utf8 -NoNewline
$providerLog=Join-Path $run.FullName 'provider.jsonl'

$providerSock=[System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback,0)
$providerSock.Start(); $providerPort=$providerSock.LocalEndpoint.Port; $providerSock.Stop()
$cdpPort=39333
if(Get-NetTCPConnection -LocalPort $cdpPort -State Listen -ErrorAction SilentlyContinue){
  throw ('调试端口 '+$cdpPort+' 已被占用；请先结束残留的 E2E 实例。')
}

$provider=$null
$app=$null
$seed=$null
try{
  $provider=Start-Process -FilePath $pythonExe -PassThru -WindowStyle Hidden `
    -ArgumentList @('-X','utf8',(Join-Path $PSScriptRoot 'fake-agent-provider.py'),$providerPort,$providerLog) `
    -RedirectStandardOutput (Join-Path $run.FullName 'provider.out') `
    -RedirectStandardError (Join-Path $run.FullName 'provider.err')
  $ready=$false
  for($i=0;$i -lt 80 -and !$ready;$i++){
    try{
      $client=[System.Net.Sockets.TcpClient]::new()
      $client.Connect('127.0.0.1',$providerPort)
      $client.Close(); $ready=$true
    }catch{Start-Sleep -Milliseconds 100}
  }
  if(!$ready){throw '假供应商未就绪'}

  $seedText=& $pythonExe -X utf8 (Join-Path $PSScriptRoot 'seed-agent-e2e.py') seed $dataDir $work $providerPort
  if($LASTEXITCODE){throw '准备隔离数据失败'}
  $seed=$seedText | Select-Object -Last 1 | ConvertFrom-Json

  $childEnv=@{
    YUNYI_DATA_DIR=$dataDir
    WEBVIEW2_USER_DATA_FOLDER=(Join-Path $run.FullName 'webview')
    NO_PROXY=(($env:NO_PROXY -split ',' | Where-Object { $_.Trim() -ne '[::1]' }) -join ',')
  }
  $app=Start-Process -FilePath $exe -PassThru -Environment $childEnv
  $live=$false
  for($i=0;$i -lt 240 -and !$live;$i++){
    if($app.HasExited){throw '测试窗口提前退出'}
    try{Invoke-RestMethod -Uri "http://127.0.0.1:$cdpPort/json/version" -TimeoutSec 1 | Out-Null; $live=$true}
    catch{Start-Sleep -Milliseconds 250}
  }
  if(!$live){throw '测试窗口未连接调试端口'}

  node (Join-Path $PSScriptRoot '../scenarios/verify-agent-desktop.cjs') $cdpPort $work (Join-Path $run.FullName 'verify.json')
  if($LASTEXITCODE){throw '桌面全局授权验收失败'}
  Write-Output ('桌面全局授权验收完成，证据：'+$run.FullName)
}finally{
  if($app -and !$app.HasExited){
    taskkill.exe /T /F /PID $app.Id | Out-Null
    $null=$app.WaitForExit(15000)
  }
  if($provider -and !$provider.HasExited){
    taskkill.exe /F /PID $provider.Id | Out-Null
    $null=$provider.WaitForExit(10000)
  }
  if($seed){
    & $pythonExe -X utf8 (Join-Path $PSScriptRoot 'seed-agent-e2e.py') cleanup $seed.namespace $seed.provider | Out-Null
  }
}
