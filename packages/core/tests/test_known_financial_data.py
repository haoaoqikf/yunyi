import pytest

from yunyi_core.agent.known_data import known_data

REQUEST = ("只用下面虚构材料，不联网。做三张图。2023/2024/2025 年，"
           "营收 100/124/150 亿元，净利润 12/16/21 亿元，经营现金流 15/19/26 亿元。")


def test_known_financial_batch_contains_clear_current_values():
    assert known_data(REQUEST)


@pytest.mark.parametrize("change", [
    lambda text: text.replace("只用下面虚构材料，", ""),
    lambda text: text.replace("2023/2024/2025", "2023/2023/2025"),
    lambda text: text.replace("12/16/21", "12/21"),
    lambda text: text.replace("15/19/26 亿元", "15/19/26"),
    lambda text: text + "还要读取附件",
    lambda text: text + "整理后发邮件并保存到文件",
    lambda text: text + "计算利润率",
    lambda text: text + "另一家营收 10/20/30 亿元",
])
def test_known_financial_batch_does_not_guess_data_or_scope(change):
    assert not known_data(change(REQUEST))


def test_known_data_supports_three_explicit_sequences_across_domains():
    evidence = known_data("只用以下数据，不联网。2023/2024 年：用户 10/20 人，运量 2.5/3 吨，耗时 1.4/1.2 秒。")
    assert evidence == (("2023", "2024"), {
        "用户": ("人", (10, 20)),
        "运量": ("吨", (2.5, 3)),
        "耗时": ("秒", (1.4, 1.2)),
    })
