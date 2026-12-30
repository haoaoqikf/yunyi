"""Synthetic, offline cross-device graph and legacy-history fixtures."""
import json


def cross_device_probe(mode):
    if mode=="图":
        body="样例趋势先回落后增长。"
        tail="## 趋势解读\n\n"+"\n\n".join(f"阶段{i}：结合图上样本，核对实际观测和一贯的统计口径。"*3 for i in range(1,5))
        chart={"type":"chart","kind":"line","title":"虚构年度趋势","x":{"label":"年度"},"y":{"label":"数量","unit":"件"},
               "categories":[str(i) for i in range(2020,2026)],"series":[{"label":"样本","values":[10,12,9,18,20,32]}]}
        plan={"semantic":{"version":1,"units":[{"id":"lead","items":["t0"],"importance":"primary","role":"reading"},
               {"id":"chart-explanation","items":["v1","t1"],"importance":"primary"}],
              "relations":[{"type":"evidence","source":"chart-explanation","target":"lead"}],
              "readingOrder":["lead","chart-explanation"]}}
        return {"kind":"text","text":json.dumps({"body":body,"component":{"type":"panel","title":"虚构年度趋势","layout":chart},"tail":tail,"answer_page":plan},ensure_ascii=False)}
    labels = ["错误异常","性能体验","网络请求","资源加载","用户行为","可用性","日志追踪"]
    details = [
        "捕获运行时异常和资源失败，记录错误栈并进行同类错误聚合。",
        "同时观察真实用户的加载与交互体验，区分实验室结果与线上变化。",
        "记录请求耗时、成功率、状态码和失败重试，关注跨端请求的关联。",
        "检查资源体积、缓存命中率及加载失败，定位弱网环境中的问题。",
        "将访问、点击、转换与会话回放结合，理解关键路径的行为。",
        "使用关键节点探测或截图探针识别白屏，关注首屏与版本稳定性。",
        "通过日志和追踪标识串联前后端，定位请求经过多个服务时的异常。",
    ]
    table={"type":"table","title":"七类监控方式对照","columns":["类型","指标","采集方式","示例工具"],"select":"row",
           "rows":[[label,f"样本指标 {i+1}","离线测试采集","测试工具 "+str(i+1)] for i,label in enumerate(labels)]}
    panel={"type":"panel","title":"七类监控方式对照","layout":table}
    if mode=="旧":
        tail="## 七类监控\n\n"+"\n".join(f"- **{name}**：{detail}" for name,detail in zip(labels,details))+"\n\n## 对照表\n\n## 注意事项\n\n统一采集口径。"
        # Body, table and its heading stay separate in the legacy layout.
        plan={"regions":[{"kind":"flow","items":["t0"]},{"kind":"cards","items":["t1","t2"]},
                         {"kind":"flow","items":["v1"]},{"kind":"cards","items":["t3"]}]}
    else:
        tail="\n\n".join(f"## {name}\n\n{detail}" for name,detail in zip(labels,details))+"\n\n## 对照表\n\n统一采集口径。"
        order=["intro",*[f"peer{i}" for i in range(7)],"evidence"]
        units=[{"id":"intro","items":["t0"],"importance":"primary","role":"reading"},
               *[{"id":f"peer{i}","items":[f"t{i+1}"],"importance":"secondary"} for i in range(7)],
               {"id":"evidence","items":["t8","v1"],"importance":"primary"}]
        plan={"semantic":{"version":1,"units":units,"relations":[
            {"type":"independent","source":f"peer{i}","target":f"peer{i+1}"} for i in range(6)],
            "readingOrder":order}}
    return {"kind":"text","text":json.dumps({"body":"监控分类示例：不同类别对应不同的采集方式。","answer_page":plan,
                                            "component":panel,"tail":tail},ensure_ascii=False)}
