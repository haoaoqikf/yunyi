# 重跑云仪的连续物理课堂

在已配置默认问答模型的 Windows 开发机上，从仓库根目录运行。将 Siena 的原始 CSV 文件保存到本机，再将下面两个路径替换成实际位置。脚本核对公开数据的内容校验和。[Siena 弹簧实验原始 CSV](https://raw.githubusercontent.com/rfinn/computational_physics/f647031fb5067d00f1a2ceb01b40c8ce5f58d448/data/shm_mass_spring_good.csv)

```powershell
$courseRun = 'C:\Temp\yunyi-course-01'
$sienaCsv = 'C:\Temp\shm_mass_spring_good.csv'
.venv/Scripts/python -m experiments.physics_course --run-dir $courseRun --siena-csv $sienaCsv
```

每次新课使用一个尚不存在的目录，生成新的笔记编号与偏好代号。在同一条时间线完成三个力学实验、Siena 传感器测量分析、RC 充电、力学回访和半周期曲线追问。收尾时讨论加速度固定零偏，再逐字重提早期口试，比较不同轮次的回忆效果。每批计算实验连续提交三段采样，采样数据随原始问题保存。

默认读取桌面应用的供应商配置和 Windows 凭据。使用自定义数据目录时可设置 `YUNYI_DATA_DIR` 或传入 `--config-db <路径>\yunyi.sqlite3`。凭据只在实际调用所选模型时从 Windows 凭据管理器读取。学生消息、偏好和请求轨迹全部写入新建的运行目录。

供应商暂时不可用或运行中断时，用原目录、CSV 和同一默认供应商及模型恢复。恢复会跳过已完成的题目和记忆操作。对于尚未完成的提问，云仪在原用户消息 ID 上重试。每次运行对一道失败题仅尝试一次。

```powershell
.venv/Scripts/python -m experiments.physics_course --run-dir $courseRun --siena-csv $sienaCsv --resume
.venv/Scripts/python experiments/verify-physics-history.py "$courseRun\classroom\yunyi.sqlite3" $courseRun
```

`design.json` 记录本次课堂的随机编号、偏好和模型。`classroom/yunyi.sqlite3` 保存消息、偏好与请求轨迹，每次发往模型之前都会登记请求。正常退出和捕获错误时，会生成审计所需的 `outbound.jsonl`、`calls.jsonl`、`attempts.jsonl`。强制中止后再次运行 `--resume` 可从数据库恢复这些文件。原始对话及这些输出仅保存在所选目录。

离线回归使用假模型，覆盖同一题的重试、崩溃恢复、记忆操作和证据导出。

```powershell
.venv/Scripts/python -m pytest experiments/physics_course/test_course.py
```

### 在日常窗口接续课堂

课堂默认保存在独立运行目录。需要在日常窗口接着问时，可先备份日常数据库，再运行以下命令。重新打开云仪后，导入的消息会显示「课堂演练」。工具保留问答、来源和组件，用原始编号去重，重复运行会跳过已恢复的记录。课堂里设置的教学偏好保留为历史消息，日常生效偏好仍由用户管理。

```powershell
.venv/Scripts/python -m experiments.physics_course.restore_history --run-dir $courseRun --target-db "$env:USERPROFILE\.yunyi\yunyi.sqlite3"
```
