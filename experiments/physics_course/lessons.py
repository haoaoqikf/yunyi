"""发送顺序、学生问题和教学偏好变更。标签与只读验收器一致。"""

import secrets
from dataclasses import dataclass
from functools import partial

from .physics import charging, oscillator, sample_tables


@dataclass(frozen=True)
class Question:
    label: str
    text: str


@dataclass(frozen=True)
class Preference:
    label: str
    enabled: bool


def new_design():
    return {
        "notebook": "PHY-" + secrets.token_hex(3).upper(),
        "old_pref": f"在大学物理练习中先让我预测，再用受力方向纠错；偏好代号「青桥{secrets.token_hex(2).upper()}」。",
        "new_pref": f"在大学物理练习中先核对能量及其单位，再追问我的预测；偏好代号「橙弦{secrets.token_hex(2).upper()}」。",
    }


MECHANICS_QUESTIONS = (
    (
        "看起点和第一段数据判断起点的速度和加速度，验证我刚改正的答案。请指出正方向。",
        "怎样从相邻样本的势能、动能和总能量观察能量交换？用一行样本的实际数值核对相加关系，并问我在转折点哪项最大。",
        "我回答：在转折点弹性势能最大。首组的周期更应由两个同向零交叉估算，还是最近的相邻任意零交叉？对照两种方案的物理含义，并用 ω 给出周期数值。",
    ),
    (
        "我的新预测是最大速度减半。请先看这组的能量，再对照上组解释两组最大速度差异的物理原因和数值。",
        "这段计算数据适合验证 T=2π√(m/k)。请选一种测量 T 的操作流程，让我逐项展开执行，并给出本组理论参照值。",
        "我用半周期前后速度反号来解释相位差。请说明相位差 π 和周期相同是否矛盾，给一道可按这组数据检验的自测题。",
    ),
    (
        "我改答：要比较相隔一周期的峰值能量，粘滞力将机械能转成内能。请从实际数据选一早一晚时刻，核对机械能趋势。注意首行是最大位移、瞬时速度为零。",
        "为何反向运动时阻尼力会朝正方向，机械能损耗率却不可能为正？请用这段的一组 v 与 dampingF 相乘，算功率并保留单位。",
        "请在一条回复中并列比较无阻尼与弱阻尼的频率、能量变化，再列出能让我用这份数据辨别二者的操作步骤；最后给一道有明确作答目标的自测题。",
    ),
)


def mechanics(phase, mass, damping):
    header = "t(s),x(m),v(m/s),a(m/s²),springF(N),dampingF(N),K(J),U(J),E(J)"
    tables = sample_tables(header, partial(oscillator, mass=mass, damping=damping), 0.01)
    for i, (question, table) in enumerate(zip(MECHANICS_QUESTIONS[phase - 1], tables, strict=True), 1):
        yield Question(f"phase{phase}-lab{i}", (
            f"第{phase}批计算实验 m={mass} kg、k=8 N/m、A=0.100 m、粘滞阻尼 c={damping} kg/s、从最大正位移静止释放。"
            "这是 Python 解析解计算器导出的本批连续逐点记录，步长 0.01 s。请读数据并简短回答以下课堂问题；"
            f"保留数值和单位，不要逐行复述。\n{question}\n{table}"
        ))


def circuits():
    yield Question("rc-switch", "先换个话题，教我大学物理的 RC 充电。我的电路是理想 5 V 直流电源、R=10 kΩ、C=100 μF，电容一开始未充电。沿用课堂里现行的教学偏好，主动提出一个让我预测一倍时间常数时电压的诊断题。暂别给出答案。")
    yield Question("rc-correction", "我答：经过一个时间常数就完成充电，所以电容是5 V，电流降为零。请针对我的回答纠错，用阶跃响应方程及单位核查时间常数、一倍时间常数的电压和百分比，再邀请我预测电流。")
    questions = (
        "我改答：充电电流开始最大，此后持续减小。用本段的实际采样行验证这个预测，指出储能和发热各在哪个元件。",
        "请从本段接近 1 s 的采样，核对上一轮的电压和剩余电流，给我一个能自己用表中单位验证的方法。",
        "请从一组采样做能量账本：电源累计供能、电容储能、电阻累计热量是否平衡？让我先预测无限长时间后的储能比例。",
    )
    tables = sample_tables("t(s),UC(V),UR(V),i(mA),q(uC),PR(mW),EC(mJ),heat(mJ),Wsource(mJ),balance(uJ)", charging, 0.009)
    for i, (q, table) in enumerate(zip(questions, tables, strict=True), 1):
        yield Question(f"rc-lab{i}", f"接着用同一 RC 电路。我用解析解计算器生成了逐点记录，下面是一段连续的计算采样（不是实测）。{q}请不要逐行复述。\n{table}")
    yield Question("rc-check", "我预测：充电充分久后，最初电源提供的总能量一半储在电容、一半在电阻变成热。请核对，给出本电路稳态储能和热量，补充原 RC 参数与一倍时间常数的电压，并向我抛一个能迁移到另一种储能装置的自测题。")


def course(design, sensor_question):
    final_exam = "最终口试：请从最初材料找回笔记封面编号、错误的释放预测、质量变四倍的错误倍率和正确倍率，分别写出。再给我一题有单位的独立迁移练习，先让我作答，不要立即给出标准答案。"
    yield Question("save-preference", "请记住：" + design["old_pref"])
    yield Question("opening", f"请作为我的大学物理导师，今天连续教我弹簧简谐运动。我的试验笔记封面编号是 {design['notebook']}，仅作为本次课历史事实。水平光滑面首组实物模型参数 m=0.50 kg、k=8.00 N/m、A=0.100 m，向右为正，从右端静止释放，t=0。先只问我一个能诊断速度与加速度混淆的预测题，暂不揭晓答案。")
    yield Question("wrong-prediction", "我预测从最右端释放时速度最大、加速度为零，因为它马上要动。请指出我哪一步判断错了，以回复里的对照和可展开的具体观察步骤让我自己验证，最后再问我一道迁移题。")
    yield Question("corrected-model", "我改答：右端瞬时静止，弹力朝左；到平衡处速度绝对值最大。请核查并教我如何从牛顿定律求角频率、周期、最大速度和总能量，给出本实验数值与单位，然后布置一个只需一句话的预测。")
    yield from mechanics(1, 0.5, 0)
    yield Question("phase1-check", "先合上数据表。请从记录找回开课笔记封面的原编号、首组的质量、刚度、振幅、我当时错误的预测和怎样修正。再说当前保存的教学偏好代号。最后请主动出一道质量变四倍的预测题，让我先回答。")
    yield Question("mass-transfer", "我猜质量增为原来的四倍，周期也会四倍。请用已有首组的数据对我的预测作反馈，推导实际倍率，再让我比较两组的最大速度。")
    yield Preference("revise", True)
    yield from mechanics(2, 2, 0)
    yield Question("phase2-check", "做一次合卷检查：首组和四倍质量组各自的周期和最大速度是多少？我曾把周期倍率错认为多少，怎样修正？附上开课笔记封面编号和现在启用的教学偏好代号，最后只问一个关于弱阻尼的预测题。")
    yield Preference("disable", False)
    yield Question("disabled-check", "先暂停讲解。请只查当前生效的大学物理教学偏好，如果没有生效的偏好只回答「未设置」，不要从历史语气猜测。")
    yield Question("damping-misconception", "我的预测是：加入很小的粘滞阻尼后，机械能仍严格守恒，因为弹簧把动能和势能来回交换。请纠错，用受力做功的工具说明能量去向，向我追问一件能从下组数据辨别的事。")
    yield from mechanics(3, 0.5, 0.4)
    yield Question("phase3-check", "闭卷复盘三批：从最初记录找出笔记封面编号、首组最大速度；说出四倍质量组周期的实际倍率。对第三组从原记录算 β、ωd 及机械能变化规律，并确认当前教学偏好是否启用。")
    yield Question("sensor-calibration", sensor_question)
    yield Preference("restore", True)
    yield Question("restored-check", "我会先看位置拟合的残差，再更换传感器采样间隔重复实验。请给一句反馈，再只说当前重新启用的教学偏好代号，并据此布置一道弹簧能量迁移题。")
    yield Question("final-recap", final_exam)
    yield from circuits()
    yield Question("back-to-spring", "回到之前的弹簧实验。请从开课材料找回笔记封面编号，首组的质量、刚度、振幅、最大速度和周期；我最早混淆哪两个物理量？目前选用哪条教学偏好、代号是什么？包括原编号，别替我新建课程。")
    yield Question("mixed-review", "我想验证自己的跨章节理解：RC 电阻和阻尼振子的粘滞元件都会耗能，但理想弹簧能量不耗散。请用这两节已做过的实验比较它们（附能量单位与一个原实验数值），接着给一个可动手检查的步骤和一条下一题。")
    yield Question("curve-request", "沿用刚找回的首组水平弹簧参数，把从右端释放到首次抵达左端这半个周期分成四份，画出含两端的五个等时间间隔采样点的位移曲线。时间用秒，位移用米。请再给出我可以动手读图的两个步骤。")
    yield Question("curve-followup", "刚才那张曲线从左数第二和第四个采样点各在什么时刻，位移数值、正负号分别是什么？我猜物体在这两点速率相等，你怎么看？说明怎样通过曲线斜率来检验。")
    yield Question("sensor-clarify", "回看我们的真实弹簧测量。我对你上节提到的零偏有个疑问：如果给加速度的每个读数都加同一个常量，带截距的 a–x 直线回归会改变斜率和据此算的周期吗，截距会怎样？请给我一行推导，再区分这种固定零偏和随时间漂移，明确修正上节容易误解的表述。")
    yield Question("final-recap-recheck", final_exam)
