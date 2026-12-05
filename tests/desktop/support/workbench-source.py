"""替换工作台的外部 HTTP 响应；使用生产数据解析器。"""
import json
from io import BytesIO
from time import monotonic, sleep
from urllib.parse import urlsplit


def build(data):
    def urlopen(request, timeout):
        url = urlsplit(request.full_url)
        assert url.scheme == "https" and url.hostname == "api.worldbank.org"
        _, _, _, country, _, metric = url.path.split("/")
        slug = f"{metric}-{country}"
        (data / f"{slug}.requested").touch()
        deadline = monotonic() + 10
        while not (data / f"{slug}.release").exists() and monotonic() < deadline:
            sleep(.02)
        if not (data / f"{slug}.release").exists():
            raise OSError("source timed out")
        seed = {"CHN": 11000, "JPN": 34000, "KOR": 31000}[country]
        if metric == "NY.GNP.PCAP.KD":
            seed += 500
        rows = [{"countryiso3code": country, "indicator": {"id": metric},
                 "date": str(year), "value": seed + (year - 2010) * 100}
                for year in (2010, 2015, 2020, 2022, 2023)]
        rows.append({**rows[-1], "countryiso3code": "XXX", "value": 123456789})
        return BytesIO(json.dumps([{}, rows]).encode())
    return urlopen
