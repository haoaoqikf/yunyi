"""只有核心认可的只读采集器可以随登记首次运行。计划仍保存为独立脚本。"""

import re

from .errors import UserError


class BackgroundSetupError(UserError):
    """本地创建失败，可将受控原因显示在原对话。"""


def observation_script(source, threshold, question):
    mentions_monitor = re.search(r"监控|监测|观察|持续|提醒|通知", question)
    declined = re.search(r"(?:不要|不用|别|不必).{0,10}(?:监控|监测|观察)", question)
    if source != "physical_memory" or "内存" not in question or not mentions_monitor or declined:
        raise BackgroundSetupError("创建任务失败：当前只读采集器与这条监控请求不匹配。")
    if re.search(r"连续.{0,10}次|恢复(?:到|线|阈值)", question) or len(re.findall(r"\d\s*[%％]", question)) > 1:
        raise BackgroundSetupError("创建任务失败：有连续采样或独立恢复线的监控须提交自定义脚本。")
    if type(threshold) not in (int, float) or not 0 <= threshold <= 100:
        raise BackgroundSetupError("创建任务失败：内存阈值必须在 0% 到 100% 之间。")
    requested = re.search(r"(?:超过|高于|大于|阈值(?:为|设为|改成)?|超|改成|改为)\s*(\d+(?:\.\d+)?)\s*[%％]", question)
    if requested and float(requested[1]) != threshold:
        raise BackgroundSetupError("创建任务失败：试采样阈值与原请求不一致。")
    return """$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
try {
    $os = Get-CimInstance -ClassName Win32_OperatingSystem
    $total = [decimal]$os.TotalVisibleMemorySize
    $free = [decimal]$os.FreePhysicalMemory
    if ($null -eq $os.FreePhysicalMemory -or $total -le 0 -or $free -lt 0 -or $free -gt $total) {
        throw 'invalid memory reading'
    }
    $usage = 100 * ($total - $free) / $total
    $threshold = %s
    $kind = if ($usage -gt $threshold) { 'alert' } else { 'recovered' }
    @{
        kind = 'event'; version = 1; id = [Guid]::NewGuid().ToString('N')
        source = 'local-device'; subject = 'physical-memory'; type = $kind
        time = [DateTimeOffset]::UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.ffffffzzz",[Globalization.CultureInfo]::InvariantCulture)
        facts = @{ usage_percent = [math]::Round($usage, 4); threshold_percent = $threshold }
    } | ConvertTo-Json -Depth 3 -Compress
} catch {
    @{ kind = 'failed' } | ConvertTo-Json -Compress
}
""" % str(threshold)
