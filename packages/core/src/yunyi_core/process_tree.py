from contextlib import asynccontextmanager
from uuid import uuid4

import win32api
import win32con
import win32job


@asynccontextmanager
async def spawn_executor(client, executable, *args, **kwargs):
    """适配器可能启动子进程。任务结束或核心退出时一并释放其临时目录。"""
    from acp import spawn_agent_process

    job = win32job.CreateJobObject(None, "Local\\yunyi-" + str(uuid4()))
    try:
        limit = win32job.QueryInformationJobObject(
            job, win32job.JobObjectExtendedLimitInformation
        )
        limit["BasicLimitInformation"]["LimitFlags"] |= (
            win32job.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        )
        win32job.SetInformationJobObject(
            job, win32job.JobObjectExtendedLimitInformation, limit
        )
        async with spawn_agent_process(
            client, executable, *args, use_unstable_protocol=True, **kwargs
        ) as pair:
            _, process = pair
            handle = win32api.OpenProcess(
                win32con.PROCESS_SET_QUOTA | win32con.PROCESS_TERMINATE,
                False,
                process.pid,
            )
            try:
                win32job.AssignProcessToJobObject(job, handle)
            finally:
                handle.Close()
            yield pair
    finally:
        job.Close()
