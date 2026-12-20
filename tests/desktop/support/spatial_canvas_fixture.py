"""Synthetic three-chart replies for the spatial canvas and explicit fallback."""


def spatial_canvas_probes():
    return (
        ("空间排版合成验证", [
            *[{ "kind":"tool","name":"deliver_visual","args":{
              "title":title, "report":True, "layout":{"type":"chart","kind":"bar","select":"point",
                  "x":{"label":"年度"},"y":{"label":"金额","unit":"亿元"},
                  "categories":["2022","2023","2024"],"series":[{"label":title,"values":values}]}
            }} for title,values in [("营收",[46,59,75]),("净利润",[8,10,13]),("业务贡献",[5,11,16])]],
            {"kind":"text","text":"<!-- yunyi-report -->\n\n## 三项指标同步改善\n\n样例营收达到 75 亿元，利润和现金流也在增长。"
             '\n\n<!-- yunyi-figures: {"figures":["营收","净利润","业务贡献"],"relation":"canvas"} -->'
             "\n\n## 完整解读\n\n详细解读：规模、盈利和回款要分开检查。"
             + "\n\n".join([""] + [
                 f"第 {i} 项验证说明：比较连续年度时先确认统计口径是否一致，避免把短期增长直接当作长期趋势。这里是固定的合成文字，只用于复核图文的排序与响应式布局。"
                 for i in range(1,8)])
             + "\n\n## 资料来源\n\n[示例年度报告](https://example.test/quarterly-source)"},
        ]),
        ("模糊引用财务图合成验证", [
            *[{ "kind":"tool","name":"deliver_visual","args":{
              "title":title, "report":True, "layout":{"type":"chart","kind":"bar","select":"point",
                  "x":{"label":"年度"},"y":{"label":"金额","unit":"亿元"},
                  "categories":["2022","2023","2024"],"series":[{"label":title,"values":values}]}
            }} for title,values in [("样例营收",[46,59,75]),("样例利润",[8,10,13]),("样例现金流",[5,11,16])]],
            {"kind":"text","text":"## 指标有所变化\n\n经营状况可依次核对。"
             "\n\n## 完整解读\n\n需要先确认统计口径，然后检查连续年度的变化。"
             + "\n\n".join([""] + [
                 f"第 {i} 项验证说明：不能把短期增长直接当作长期趋势。这里是固定的合成文字，用于复核没有明确锚点时的降级布局。"
                 for i in range(1,8)])
             + "\n\n## 资料来源\n\n[示例年度报告](https://example.test/quarterly-source)"},
        ]),
    )
