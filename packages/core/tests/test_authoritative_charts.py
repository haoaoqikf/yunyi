from yunyi_core.authoritative_charts import verified_chart_values


URL = "https://api.worldbank.org/v2/country/CHN/indicator/NY.GDP.MKTP.CD?date=2020:2022&format=json"
REQUEST = "按万亿美元展示总量，并展示同比增长率，统一四舍五入到两位。"


def evidence():
    return {"url": URL, "title": "世界银行公开原始观测",
            "content": "GDP (current US$) [NY.GDP.MKTP.CD] | CHN 2020: 14996469235437.4\n"
                       "GDP (current US$) [NY.GDP.MKTP.CD] | CHN 2021: 18201780088275.6\n"
                       "GDP (current US$) [NY.GDP.MKTP.CD] | CHN 2022: 18316765021690"}


def node(title, unit, years, numbers):
    return {"title": title, "kind": "bar", "x": {"label": "年份"}, "y": {"label": title, "unit": unit},
            "categories": years, "series": [{"label": title, "values": numbers}]}


def test_public_chart_uses_exact_observations_not_model_values():
    data = [
        node("GDP 总量", "万亿美元", ["2020", "2021", "2022"], [0, 0, 0]),
        node("GDP 同比增长率", "%", ["2021", "2022"], [20, 0.64]),
    ]
    cards = verified_chart_values(REQUEST, evidence(), data)
    assert cards[0]["series"][0]["values"] == [15, 18.2, 18.32]
    assert cards[1]["series"][0]["values"] == [21.37, 0.63]
    assert data[1]["series"][0]["values"] == [20, 0.64]


def test_no_calculation_across_gap_and_no_guessed_units():
    d = evidence()
    d["content"] = "\n".join(line for line in d["content"].splitlines() if "2021:" not in line)
    assert verified_chart_values(REQUEST, d, [node("GDP 同比", "%", ["2021", "2022"], [20, 20])]) is None
    assert verified_chart_values(REQUEST, evidence(), [node("GDP 总量", "亿元", ["2020", "2022"], [0, 0])]) is None
    assert verified_chart_values(REQUEST, evidence(), [node("GDP 总量", "美元", ["2020", "2024"], [0, 0])]) is None


def test_per_capita_does_not_authorize_other_unverified_transforms():
    d = evidence()
    d["url"] = d["url"].replace("NY.GDP.MKTP.CD", "NY.GDP.PCAP.CD")
    d["content"] = d["content"].replace("NY.GDP.MKTP.CD", "NY.GDP.PCAP.CD").replace(
        "GDP (current US$)", "GDP per capita (current US$)"
    )
    years = ["2020", "2021", "2022"]
    assert verified_chart_values(REQUEST, d, [node("GDP 人均", "美元", years, [0, 0, 0])])
    for title in ("GDP 人均平均值", "GDP 人均差额", "GDP 人均预测", "GDP 总量"):
        assert verified_chart_values(REQUEST, d, [node(title, "美元", years, [0, 0, 0])]) is None


def test_public_chart_keeps_official_annual_growth_rates_without_deriving_again():
    d = evidence()
    d["url"] = URL.replace("NY.GDP.MKTP.CD", "NY.GDP.MKTP.KD.ZG")
    d["content"] = "\n".join(
        f"GDP growth (annual %) [NY.GDP.MKTP.KD.ZG] | CHN {year}: {value}"
        for year, value in [(2020, "2.24"), (2021, "8.45"), (2022, "-0.5")]
    )
    form = node("GDP 同比增长率", "%", ["2020", "2021", "2022"], [10, 10, 10])
    cards = verified_chart_values("按官方增长率绘图，保留两位。", d, [form])
    assert cards[0]["series"][0]["values"] == [2.24, 8.45, -0.5]
    trend = verified_chart_values("看看官方增长率变化趋势。", d, [form])
    assert trend[0]["series"][0]["values"] == [2.24, 8.45, -0.5]
    assert verified_chart_values("计算增长率的同比变化。", d, [form]) is None


def test_inflation_rate_and_price_index_keep_their_different_meanings():
    years = ["2021", "2022"]
    form = node("消费者通胀同比", "%", years, [999, 999])

    def observations(indicator, label, values):
        return {"url": URL.replace("NY.GDP.MKTP.CD", indicator),
                "content": "\n".join(f"{label} [{indicator}] | CHN {year}: {value}"
                                     for year, value in zip(["2020", *years], values))}

    rate = observations("FP.CPI.TOTL.ZG", "Inflation, consumer prices (annual %)", [1, 2, 4])
    reports = verified_chart_values("绘制消费者通胀同比。", rate, [form])
    assert reports[0]["series"][0]["values"] == [2, 4]
    level = observations("FP.CPI.TOTL", "Consumer price index (2010 = 100)", [100, 110, 121])
    reports = verified_chart_values("从 CPI 指数计算消费者通胀同比。", level, [form])
    assert reports[0]["series"][0]["values"] == [10, 10]
    assert verified_chart_values("消费者通胀率的同比增幅。", rate, [form]) is None
