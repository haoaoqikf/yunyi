"""发现的结构化证据适配器；所有外发参数来自公开的限定集合。"""

import asyncio
from datetime import datetime
from decimal import Decimal
import json
import re
from urllib.parse import parse_qs, urlsplit

import httpx

from .agent.web import PublicFetchFailed, public_fetch_failure
from .discovery_feeds import plain

# ISO 3166-1 alpha-3；不允许模型把任意标识符充作 URL 参数。
COUNTRIES = frozenset("""
ABW AFG AGO AIA ALA ALB AND ARE ARG ARM ASM ATA ATF ATG AUS AUT
AZE BDI BEL BEN BES BFA BGD BGR BHR BHS BIH BLM BLR BLZ BMU BOL
BRA BRB BRN BTN BVT BWA CAF CAN CCK CHE CHL CHN CIV CMR COD COG
COK COL COM CPV CRI CUB CUW CXR CYM CYP CZE DEU DJI DMA DNK DOM
DZA ECU EGY ERI ESH ESP EST ETH FIN FJI FLK FRA FRO FSM GAB GBR
GEO GGY GHA GIB GIN GLP GMB GNB GNQ GRC GRD GRL GTM GUF GUM GUY
HKG HMD HND HRV HTI HUN IDN IMN IND IOT IRL IRN IRQ ISL ISR ITA
JAM JEY JOR JPN KAZ KEN KGZ KHM KIR KNA KOR KWT LAO LBN LBR LBY
LCA LIE LKA LSO LTU LUX LVA MAC MAF MAR MCO MDA MDG MDV MEX MHL
MKD MLI MLT MMR MNE MNG MNP MOZ MRT MSR MTQ MUS MWI MYS MYT NAM
NCL NER NFK NGA NIC NIU NLD NOR NPL NRU NZL OMN PAK PAN PCN PER
PHL PLW PNG POL PRI PRK PRT PRY PSE PYF QAT REU ROU RUS RWA SAU
SDN SEN SGP SGS SHN SJM SLB SLE SLV SMR SOM SPM SRB SSD STP SUR
SVK SVN SWE SWZ SXM SYC SYR TCA TCD TGO THA TJK TKL TKM TLS TON
TTO TUN TUR TUV TWN TZA UGA UKR UMI URY USA UZB VAT VCT VEN VGB
VIR VNM VUT WLF WSM YEM ZAF ZMB ZWE
""".split())
MAX_BYTES = 96_000


def world_bank_indicator(url):
    part = urlsplit(url)
    if part.hostname != "data.worldbank.org":
        return None
    match = re.fullmatch(r"/indicator/([A-Z][A-Z0-9]*(?:\.[A-Z0-9]+){1,8})/?", part.path)
    return match[1] if match and len(match[1]) <= 40 else None


def valid_range(countries, start, end):
    return (1 <= len(countries) <= 4 and len(set(countries)) == len(countries)
            and all(code in COUNTRIES for code in countries)
            and 1960 <= start <= end <= datetime.now().year and end - start <= 20)


def observations(payload, indicator, country, start, end):
    """核对官方响应，保留有值的真实观测，不推断单位、不填补缺年。"""
    if not isinstance(payload, list) or len(payload) != 2 or not isinstance(payload[0], dict):
        raise ValueError("invalid dataset envelope")
    metadata, rows = payload
    if rows is None and metadata.get("total") == 0:
        return []
    if (not isinstance(rows, list) or metadata.get("pages") not in (0, 1)
            or metadata.get("total") != len(rows) or len(rows) > end - start + 1):
        raise ValueError("invalid dataset rows")
    lines, seen = [], set()
    for row in rows:
        if not isinstance(row, dict) or not isinstance(row.get("indicator"), dict):
            raise ValueError("invalid observation")
        label = row["indicator"].get("value")
        year, value = row.get("date"), row.get("value")
        if (row["indicator"].get("id") != indicator or row.get("countryiso3code") != country
                or not isinstance(year, str) or not re.fullmatch(r"[0-9]{4}", year)
                or not start <= int(year) <= end or year in seen
                or not isinstance(label, str) or not label.strip()):
            raise ValueError("unverified observation")
        seen.add(year)
        if value is None:
            continue
        if type(value) not in (int, Decimal) or isinstance(value, Decimal) and not value.is_finite():
            raise ValueError("invalid value")
        line = f"{plain(label, 66)} [{indicator}] | {country} {year}: {value}"
        if len(line) <= 140:
            lines.append(line)
    return sorted(lines)


def world_bank_observations_request(url):
    """Only the public HTTPS indicator route; don't send arbitrary URL parameters."""
    try:
        part = urlsplit(url)
        if (part.scheme != "https" or part.netloc.lower() != "api.worldbank.org"
                or part.fragment or len(part.query) > 160):
            return None
        match = re.fullmatch(r"/v2/country/([A-Z]{3})/indicator/([A-Z][A-Z0-9]*(?:\.[A-Z0-9]+){1,8})/?", part.path)
        if not match or len(match[2]) > 40:
            return None
        query = parse_qs(part.query, strict_parsing=True, keep_blank_values=True, max_num_fields=2)
        if set(query) != {"date", "format"} or query["format"] != ["json"] or len(query["date"]) != 1:
            return None
        period = re.fullmatch(r"(\d{4}):(\d{4})", query["date"][0], flags=re.ASCII)
        if not period:
            return None
        country, indicator = match.groups()
        start, end = map(int, period.groups())
        return (indicator, country, start, end) if valid_range([country], start, end) else None
    except ValueError:
        return None


async def read_world_bank_observations(client, indicator, country, start, end, *, timeout, discovery=False):
    # Rebuild the complete URL. No user host, credentials, parameter name or redirect is followed.
    root = f"https://api.worldbank.org/v2/country/{country}/indicator/{indicator}"
    url = root if discovery else f"{root}?date={start}:{end}&format=json"
    params = {"date": f"{start}:{end}", "format": "json", "per_page": 25, "source": 2} if discovery else None
    try:
        async with asyncio.timeout(timeout), client.stream("GET", url, params=params) as response:
            response.raise_for_status()
            payload = bytearray()
            async for chunk in response.aiter_bytes():
                if len(payload) + len(chunk) > MAX_BYTES:
                    raise ValueError("dataset too large")
                payload.extend(chunk)
            data = json.loads(payload, parse_float=Decimal)
            return observations(data, indicator, country, start, end)
    except (httpx.HTTPError, TimeoutError) as exc:
        raise public_fetch_failure(exc) from None


async def read_public_indicator(url):
    request = world_bank_observations_request(url)
    if request is None:
        return None
    async with httpx.AsyncClient(timeout=32, follow_redirects=False) as client:
        try:
            lines = await read_world_bank_observations(client, *request, timeout=32)
        except ValueError:
            raise PublicFetchFailed("世界银行观测格式无法核验。", "unsupported") from None
    if not lines:
        raise PublicFetchFailed("世界银行没有返回有效观测。", "insufficient")
    return {"url": url, "title": "世界银行公开原始观测", "content": "\n".join(lines)}


async def fetch_world_bank(indicator, countries, start, end, current):
    # The real public endpoint can exceed five seconds even for a valid
    # request. Keep the caller's overall deadline and spend the time once.
    async with httpx.AsyncClient(timeout=8, follow_redirects=False) as client:
        async def fetch(code):
            if not current():
                return []
            # A single observation fits the ordinary exact-URL request. The
            # optional source/paging variant can time out even when that same
            # public observation is available through the canonical query.
            return await read_world_bank_observations(
                client, indicator, code, start, end, timeout=9, discovery=(start != end),
            )

        result, failure = [], None
        # 小批次按国家请求；收到限流不启动后续批次。
        for i in range(0, len(countries), 2):
            batch = await asyncio.gather(*(fetch(code) for code in countries[i:i+2]), return_exceptions=True)
            for item in batch:
                if isinstance(item, BaseException):
                    if not isinstance(item, (ValueError, PublicFetchFailed)):
                        raise item
                    if failure is None or isinstance(item, PublicFetchFailed) and item.reason == "rate-limited":
                        failure = item
                else:
                    result.extend(item)
            if isinstance(failure, PublicFetchFailed) and failure.reason == "rate-limited":
                raise failure
        if not result and failure:
            raise failure
        return result
