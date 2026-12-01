param(
  [Parameter(Mandatory=$true)][string]$Binary,
  [string]$Python='.venv/Scripts/python.exe',
  [string]$Evidence=('.tools/motion-'+(Get-Date -Format 'yyyyMMdd-HHmmssfff')),
  [switch]$Baseline,
  [switch]$Resume
)
$ErrorActionPreference='Stop'
$exe=(Resolve-Path $Binary).Path
if((Split-Path $exe -Leaf) -ne 'yunyi-e2e.exe'){throw '仅允许专用 yunyi-e2e.exe，不操作日常窗口。'}
$pythonExe=(Resolve-Path $Python).Path
if($Resume){
  if($Baseline -or !(Test-Path (Join-Path $Evidence 'verify.json'))){throw '恢复仅用于已有新版验收目录。'}
  if(Test-Path (Join-Path $Evidence 'resume.json')){throw '已有恢复报告，请保留证据，不要覆盖。'}
  $run=Get-Item $Evidence
}else{
  if(Test-Path $Evidence){throw '证据目录必须不存在。'}
  $run=New-Item -ItemType Directory $Evidence
}
$dataDir=Join-Path $run.FullName 'data'
if(!$Resume){
  & $pythonExe -X utf8 "$PSScriptRoot/seed-motion-classroom.py" $dataDir
  if($LASTEXITCODE){throw '准备隔离课堂失败'}
}
$phases=if($Baseline){@('baseline')}elseif($Resume){@('resume','restored')}else{@('verify','restored')}
foreach($phase in $phases){
  $sock=[System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback,0)
  $sock.Start(); $port=$sock.LocalEndpoint.Port; $sock.Stop()
  # httpx 0.28 会把 [::1] 错转为 all://*[::1]；只在测试子进程移除该重复写法。
  # 原始 ::1 排除项及其余代理配置保留，不改变当前 shell 或日常应用环境。
  $childEnv=@{
    YUNYI_DATA_DIR=$dataDir
    WEBVIEW2_USER_DATA_FOLDER=(Join-Path $run.FullName ('webview-'+$phase))
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-address=127.0.0.1 --remote-debugging-port=$port"
    NO_PROXY=(($env:NO_PROXY -split ',' | Where-Object { $_.Trim() -ne '[::1]' }) -join ',')
  }
  $app=Start-Process -FilePath $exe -PassThru -Environment $childEnv
  $coreProcesses=@()
  try{
    $live=$null
    for($i=0;$i -lt 60 -and !$live;$i++){
      if($app.HasExited){throw '测试窗口提前退出'}
      try{$live=Invoke-RestMethod -Uri "http://127.0.0.1:$port/json/version" -TimeoutSec 1}
      catch{Start-Sleep -Milliseconds 250}
    }
    if(!$live){throw '隔离窗口未连接'}
    $coreProcesses=@(Get-CimInstance Win32_Process | Where-Object { $_.ParentProcessId -eq $app.Id -and $_.Name -eq 'yunyi-core.exe' })
    if(!$coreProcesses.Count){throw '未观察到本次测试的核心进程'}
    node "$PSScriptRoot/verify-motion-desktop.cjs" $port $phase $run.FullName
    if($LASTEXITCODE){throw "运动验收失败：$phase"}
  }finally{
    # 只终止本次启动的进程树，并确认真正退出；下一阶段不是页面刷新。
    if(!$app.HasExited){
      taskkill.exe /T /F /PID $app.Id | Out-Null
      if($LASTEXITCODE -and !$app.HasExited){throw '清理测试进程失败'}
      if(!$app.WaitForExit(15000)){throw '测试宿主未退出'}
    }
    foreach($core in $coreProcesses){
      $survivor=Get-CimInstance Win32_Process -Filter "ProcessId=$($core.ProcessId)"
      if($survivor -and $survivor.CreationDate -eq $core.CreationDate){
        taskkill.exe /T /F /PID $core.ProcessId | Out-Null
        if($LASTEXITCODE){throw '测试核心未退出'}
      }
      $remaining=Get-CimInstance Win32_Process -Filter "ProcessId=$($core.ProcessId)"
      if($remaining -and $remaining.CreationDate -eq $core.CreationDate){throw '测试核心仍在运行'}
    }
    @{hostPid=$app.Id; corePids=@($coreProcesses.ProcessId); hostExited=$app.HasExited; coresExited=$true} |
      ConvertTo-Json | Set-Content -Encoding utf8 (Join-Path $run.FullName ($phase+'-lifecycle.json'))
  }
}
Write-Output ('运动验收完成，证据：'+$run.FullName)
