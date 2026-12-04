"""固定的 Windows 硬件查询。"""

import asyncio
import os
import subprocess
from pathlib import Path

from pydantic_ai.exceptions import ModelRetry


_QUERY = """
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$os = Get-CimInstance Win32_OperatingSystem
$hasMemory = $os.TotalVisibleMemorySize -gt 0 -and $null -ne $os.FreePhysicalMemory -and $os.FreePhysicalMemory -le $os.TotalVisibleMemorySize
[ordered]@{
    cpu = @(Get-CimInstance Win32_Processor | Select-Object Name, NumberOfCores, NumberOfLogicalProcessors)
    memory_bytes = (Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory
    memory_usage_percent = if ($hasMemory) { [math]::Round(100 * (1 - $os.FreePhysicalMemory / $os.TotalVisibleMemorySize), 1) } else { $null }
    gpu = @(Get-CimInstance Win32_VideoController | Select-Object Name)
    motherboard = @(Get-CimInstance Win32_BaseBoard | Select-Object Manufacturer, Product)
    windows = $os | Select-Object Caption, Version, BuildNumber, OSArchitecture
} | ConvertTo-Json -Depth 4 -Compress
"""


async def query_computer_specs():
    shell = Path(os.environ.get("SystemRoot", r"C:\Windows")) / (
        "System32/WindowsPowerShell/v1.0/powershell.exe"
    )
    try:
        process = await asyncio.create_subprocess_exec(
            str(shell), "-NoLogo", "-NoProfile", "-NonInteractive", "-Command", _QUERY,
            cwd=Path.home(), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
    except OSError as exc:
        raise ModelRetry("无法启动 Windows 系统信息查询。") from exc

    try:
        output, _ = await asyncio.wait_for(process.communicate(), timeout=15)
    except (TimeoutError, asyncio.CancelledError) as exc:
        if process.returncode is None:
            process.kill()
        await process.wait()
        if isinstance(exc, asyncio.CancelledError):
            raise
        raise ModelRetry("Windows 系统信息查询超时。") from exc
    if process.returncode != 0 or not output.strip():
        raise ModelRetry("Windows 未能返回系统信息。")
    return output.decode("utf-8").strip()
