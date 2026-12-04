"""课堂解析解、连续采样和公开传感器数据。"""

import csv
import hashlib
import itertools
import math
import statistics


def oscillator(t, mass, damping):
    stiffness, amplitude = 8, 0.1
    omega = math.sqrt(stiffness / mass)
    beta = damping / (2 * mass)
    frequency = math.sqrt(omega**2 - beta**2)
    decay = math.exp(-beta * t)
    sine = math.sin(frequency * t)
    x = amplitude * decay * (math.cos(frequency * t) + beta / frequency * sine)
    v = -amplitude * omega * omega / frequency * decay * sine
    a = (-stiffness * x - damping * v) / mass
    kinetic, potential = mass * v * v / 2, stiffness * x * x / 2
    return t, x, v, a, -stiffness * x, -damping * v, kinetic, potential, kinetic + potential


def charging(t):
    voltage, resistance, capacitance = 5, 10000, 100e-6
    ratio = math.exp(-t / (resistance * capacitance))
    u = voltage * (1 - ratio)
    current = voltage / resistance * ratio
    charge = capacitance * u
    stored = 0.5 * capacitance * u * u
    work = voltage * charge
    heat = 0.5 * capacitance * voltage**2 * (1 - ratio**2)
    return (t, u, voltage - u, 1000 * current, 1e6 * charge, 1000 * current * current * resistance,
            1000 * stored, 1000 * heat, 1000 * work, 1e6 * (work - stored - heat))


def sample_tables(header, sample, interval):
    """三个各超过 8,550 字符的窗口连续采样，供独立历史压缩检查。"""
    ticks = itertools.count()
    for _ in range(3):
        lines = [header]
        size = len(header)
        while size < 8550:
            row = ",".join(f"{v:.6f}" for v in sample(next(ticks) * interval))
            lines.append(row)
            size += len(row) + 1
        yield "\n".join(lines)


def siena_question(path):
    text = path.read_text(encoding="utf-8-sig").strip()
    # 固定教学材料的版本；允许 Windows 换行、末尾空行及 BOM。
    if hashlib.sha256(text.encode()).hexdigest() != "b568e6f19b0bd2c18b334c1709f735c32cba655dd656937ac37737f8702abf50":
        raise ValueError("CSV 与课程使用的 Siena 101 点弹簧数据不符，下载地址见课程 README。")
    rows = list(csv.reader(text.splitlines()))[1:]
    slope, intercept = statistics.linear_regression([float(r[1]) for r in rows], [float(r[3]) for r in rows])
    return (
        "我现在导入 Siena 公开课实验中真实记录的101个时间、位置、速度、加速度点（与上述计算实验分开）。"
        f"我的最小二乘工具给出加速度对位置斜率 {slope:.5f} s^-2、平衡位置 {-intercept / slope:.5f} m；"
        "直接从位置余弦拟合的周期约 0.7509 s。请由加速度回归独立算出另一周期，并解释测量偏置、导数噪声如何影响两个估算；"
        "不能把真实测量硬套首组模型参数。然后让我选择可信度检查。\n" + text
    )
