import asyncio
import logging
import os
import re
import time
from datetime import UTC, datetime
from typing import Any

import httpx
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from .db import AsyncSessionLocal
from .models import Node, Source
from .parsers.clash import detect_country, parse_clash_yaml
from .parsers.singbox import parse_singbox_json
from .parsers.uri import parse_subscription_text

DEFAULT_UA = "clash.meta/v1.19.29"
TRANSIENT_HTTP_STATUSES = {429, 500, 502, 503, 504}
CONNECTION_ERRORS = (httpx.NetworkError, httpx.TimeoutException, httpx.RemoteProtocolError, TimeoutError, OSError)
logger = logging.getLogger(__name__)


def get_sync_interval_seconds() -> int:
    raw = os.getenv("SYNC_INTERVAL_MINUTES", "120").strip()
    try:
        minutes = int(raw)
    except ValueError:
        minutes = 120
    minutes = max(5, min(minutes, 1440))
    return minutes * 60


async def fetch_remote_subscription(
    url: str,
    *,
    source_id: int | None = None,
    timeout: float = 30.0,
    max_attempts: int = 3,
    backoff_seconds: tuple[float, ...] = (2.0, 5.0),
) -> httpx.Response:
    fallback_proxy = os.getenv("SUBSCRIPTION_SYNC_PROXY", "").strip() if url.startswith("https://") else ""
    proxy = None
    last_exc: Exception | None = None
    for attempt in range(max_attempts):
        try:
            async with httpx.AsyncClient(proxy=proxy, timeout=timeout, follow_redirects=True) as client:
                resp = await client.get(url, headers={"User-Agent": DEFAULT_UA})
                if resp.status_code == 200:
                    return resp
                if resp.status_code in TRANSIENT_HTTP_STATUSES:
                    last_exc = ValueError(f"HTTP Status {resp.status_code}")
                else:
                    raise ValueError(f"HTTP Status {resp.status_code}")
        except (httpx.HTTPError, TimeoutError, OSError) as exc:
            if fallback_proxy and proxy is None and attempt + 1 < max_attempts and isinstance(exc, CONNECTION_ERRORS):
                proxy = fallback_proxy
                logger.warning(
                    "Subscription connection failed; retrying through proxy (source_id=%s, error_type=%s)",
                    source_id,
                    type(exc).__name__,
                )
                continue
            last_exc = ValueError(f"Subscription proxy request failed ({type(exc).__name__})") if proxy else exc

        if not backoff_seconds:
            break
        if attempt + 1 < max_attempts:
            await asyncio.sleep(backoff_seconds[min(attempt, len(backoff_seconds) - 1)])

    if last_exc is not None:
        raise last_exc
    raise ValueError("Remote subscription fetch failed")

def parse_userinfo_header(header_val: str) -> dict[str, int | None]:
    info: dict[str, int | None] = {
        "upload": 0,
        "download": 0,
        "total": 0,
        "expire": None
    }
    if not header_val:
        return info
    for part in header_val.split(";"):
        part = part.strip()
        if "=" in part:
            k, v = part.split("=", 1)
            k = k.strip().lower()
            try:
                val = int(v.strip())
                if k in info:
                    info[k] = val
            except ValueError:
                pass
    return info

def clean_node_name(name: str) -> str:
    cleaned = re.sub(r"\s+", " ", name).strip()
    return cleaned

def extract_source_code(source_name: str, explicit_code: str | None = None) -> str:
    if explicit_code and explicit_code.strip():
        return explicit_code.strip().upper()[:4]
    letters = re.findall(r'[A-Za-z]', source_name or "")
    if len(letters) >= 2:
        return (letters[0] + letters[1]).upper()
    elif len(letters) == 1:
        return (letters[0] + 'X').upper()
    return "MY"

def strip_all_flags(text: str) -> str:
    """清理字符串中已有的所有国旗 emoji，避免重复出现两面旗帜"""
    clean = re.sub(r'[\U0001F1E6-\U0001F1FF]{2}', '', text)
    clean = clean.replace('🌐', '').strip()
    return clean

def format_clean_node_name(source_code: str, orig_name: str, flag: str, is_res: bool, idx: int, protocol_type: str) -> str:
    base = strip_all_flags(orig_name).strip()
    # 去除多余前导分隔符，统一按源前缀与国家旗帜命名，不再猜测住宅名称
    base = re.sub(r'^\s*[-_·]\s*', '', base)
    return f"[{source_code}] {flag} {base or f'节点-{idx:02d}'}"

async def sync_single_source(source_id: int, session: AsyncSession) -> bool:
    stmt = select(Source).where(Source.id == source_id, Source.deleted_at.is_(None)).with_for_update()
    result = await session.execute(stmt)
    source = result.scalar_one_or_none()
    if not source:
        return False

    source.status = "updating"
    await session.commit()

    content = ""
    userinfo_header = None
    raw_nodes: list[dict[str, Any]] = []

    try:
        if source.source_type == "local_yaml" or source.url.startswith("local://"):
            content = source.raw_content or ""
        elif source.url.startswith("anytls://"):
            content = source.url
        else:
            response = await fetch_remote_subscription(source.url, source_id=source_id)
            content = response.text
            userinfo_header = response.headers.get("subscription-userinfo")

        # Try Clash YAML first, then Sing-box JSON, then URI/Base64
        raw_nodes = parse_clash_yaml(content)
        if not raw_nodes:
            raw_nodes = parse_singbox_json(content)
        if not raw_nodes:
            raw_nodes = parse_subscription_text(content)

        if not raw_nodes:
            raise ValueError("No valid proxy nodes extracted from payload")

        # Serialize final node writes with deletion; a source may have been deleted during the fetch.
        source = await session.scalar(
            select(Source).where(Source.id == source_id, Source.deleted_at.is_(None))
            .with_for_update().execution_options(populate_existing=True)
        )
        if not source:
            await session.rollback()
            return False
        if userinfo_header:
            uinfo = parse_userinfo_header(userinfo_header)
            source.traffic_used = (uinfo.get("upload") or 0) + (uinfo.get("download") or 0)
            source.traffic_total = uinfo.get("total") or 0
            if uinfo.get("expire"):
                source.expire_at = datetime.fromtimestamp(uinfo["expire"], UTC)

        # 增量比对更新：保留稳定节点的 ID、历史测速延迟与状态，防止洗成白板或造成并发 StaleDataError
        existing_res = await session.execute(
            select(Node).where(Node.source_id == source.id)
        )
        existing_nodes = list(existing_res.scalars().all())
        unmatched_existing = {n.id: n for n in existing_nodes}

        source_code = getattr(source, "code", None) or extract_source_code(source.name)
        source.code = source_code
        is_premium = getattr(source, "tier", "standard") == "premium"

        for idx, item in enumerate(raw_nodes, 1):
            orig_name = str(item.get("name", "")).strip()
            flag, code = detect_country(orig_name)
            ntype = str(item.get("type", "unknown"))
            server = str(item.get("server", ""))
            port = int(item.get("port", 0))

            display_name = format_clean_node_name(source_code, orig_name, flag, is_premium, idx, ntype)

            # 优先精确匹配 (server, port, ntype, orig_name)，其次匹配 (server, port, ntype)
            matched_node = None
            for nid, ex in list(unmatched_existing.items()):
                if ex.server == server and ex.port == port and ex.node_type == ntype and ex.original_name == orig_name:
                    matched_node = unmatched_existing.pop(nid)
                    break
            if not matched_node:
                for nid, ex in list(unmatched_existing.items()):
                    if ex.server == server and ex.port == port and ex.node_type == ntype:
                        matched_node = unmatched_existing.pop(nid)
                        break

            if matched_node:
                matched_node.original_name = orig_name
                matched_node.display_name = display_name
                matched_node.country_code = code
                matched_node.country_flag = flag
                matched_node.is_residential = is_premium
                matched_node.config_json = item
            else:
                node_rec = Node(
                    source_id=source.id,
                    original_name=orig_name,
                    display_name=display_name,
                    node_type=ntype,
                    server=server,
                    port=port,
                    country_code=code,
                    country_flag=flag,
                    is_residential=is_premium,
                    config_json=item
                )
                session.add(node_rec)

        # 清理上游已下线的历史节点
        for old_node in unmatched_existing.values():
            await session.delete(old_node)

        source.status = "healthy"
        source.error_message = None
        source.node_count = len(raw_nodes)
        source.last_sync_at = datetime.now(UTC)
        source.raw_content = content
        await session.commit()

        # 异步触发该源节点的即时后台并发测速
        asyncio.create_task(ping_source_nodes(source.id))
        return True

    except Exception as e:
        logger.warning("Source sync failed (source_id=%s, error_type=%s, detail=%s)", source_id, type(e).__name__, str(e)[:120])
        await session.rollback()
        await session.execute(
            update(Source).where(Source.id == source_id, Source.deleted_at.is_(None))
            .values(status="error", error_message=str(e), last_sync_at=datetime.now(UTC))
        )
        await session.commit()
        return False

async def sync_all_sources():
    async with AsyncSessionLocal() as session:
        stmt = select(Source.id).where(Source.enabled.is_(True), Source.deleted_at.is_(None))
        result = await session.execute(stmt)
        source_ids = result.scalars().all()
        for sid in source_ids:
            try:
                await sync_single_source(sid, session)
            except Exception as exc:
                await session.rollback()
                logger.warning("Source synchronization failed (source_id=%s, error=%s)", sid, type(exc).__name__)

async def background_sync_worker():
    while True:
        try:
            await sync_all_sources()
        except Exception as exc:
            logger.warning("Background synchronization failed (error=%s)", type(exc).__name__)
        await asyncio.sleep(get_sync_interval_seconds())


# ==================== 后端定时巡检与延迟测速工作者 ====================

async def ping_single_node(host: str, port: int, node_type: str, timeout: float = 2.5) -> dict[str, Any]:
    if node_type.lower() == "tailscale" or not host or port <= 0:
        return {"latency": None, "status": "ok", "error": None}
    t0 = time.perf_counter()
    try:
        reader, writer = await asyncio.wait_for(asyncio.open_connection(host, port), timeout=timeout)
        rtt = (time.perf_counter() - t0) * 1000.0
        writer.close()
        try:
            await writer.wait_closed()
        except Exception as exc:
            logger.debug("Connection close failed (error=%s)", type(exc).__name__)
        return {"latency": round(rtt, 1), "status": "ok", "error": None}
    except ConnectionRefusedError:
        rtt = (time.perf_counter() - t0) * 1000.0
        if node_type == "hysteria2":
            return {"latency": round(rtt, 1), "status": "ok", "error": None}
        return {"latency": round(rtt, 1), "status": "refused", "error": "Connection refused"}
    except TimeoutError:
        return {"latency": None, "status": "timeout", "error": "Connection timed out"}
    except Exception as e:
        return {"latency": None, "status": "error", "error": str(e)}

async def ping_source_nodes(source_id: int, timeout: float = 2.5, concurrency: int = 20):
    """针对指定数据源的节点执行后台异步并发测速"""
    try:
        async with AsyncSessionLocal() as session:
            stmt = select(Node.id, Node.server, Node.port, Node.node_type).join(Source, Node.source_id == Source.id).where(Node.source_id == source_id, Source.deleted_at.is_(None))
            res = await session.execute(stmt)
            node_items = res.all()
            if not node_items:
                return

            sem = asyncio.Semaphore(concurrency)

            async def worker(nid: int, host: str, port: int, ntype: str):
                async with sem:
                    ping_res = await ping_single_node(host, port, ntype, timeout=timeout)
                    return nid, ping_res

            results = await asyncio.gather(*(worker(nid, s, p, t) for nid, s, p, t in node_items))
            now = datetime.now(UTC)
            for nid, ping_res in results:
                await session.execute(
                    update(Node)
                    .where(Node.id == nid, Node.source.has(Source.deleted_at.is_(None)))
                    .values(
                        latency=ping_res["latency"],
                        latency_status=ping_res["status"],
                        latency_updated_at=now
                    )
                )
            await session.commit()
    except Exception as exc:
        logger.warning("Source nodes ping failed (source_id=%s, error=%s)", source_id, type(exc).__name__)


async def ping_all_nodes(timeout: float = 2.5, concurrency: int = 20):
    """全量节点后台巡检测速，使用原子 update 防范并发 StaleDataError"""
    async with AsyncSessionLocal() as session:
        stmt = select(Node.id, Node.server, Node.port, Node.node_type).join(Source, Node.source_id == Source.id).where(Source.deleted_at.is_(None))
        res = await session.execute(stmt)
        node_items = res.all()
        if not node_items:
            return

        sem = asyncio.Semaphore(concurrency)

        async def worker(nid: int, host: str, port: int, ntype: str):
            async with sem:
                ping_res = await ping_single_node(host, port, ntype, timeout=timeout)
                return nid, ping_res

        results = await asyncio.gather(*(worker(nid, s, p, t) for nid, s, p, t in node_items))
        now = datetime.now(UTC)
        for nid, ping_res in results:
            await session.execute(
                update(Node)
                .where(Node.id == nid, Node.source.has(Source.deleted_at.is_(None)))
                .values(
                    latency=ping_res["latency"],
                    latency_status=ping_res["status"],
                    latency_updated_at=now
                )
            )
        await session.commit()


async def background_ping_worker():
    # 启动等待 5 秒后执行首次全节点测速巡检，随后每 5 分钟 (300秒) 定时持续更新数据库
    await asyncio.sleep(5)
    while True:
        try:
            await ping_all_nodes()
        except Exception as exc:
            logger.warning("Background latency check failed (error=%s)", type(exc).__name__)
        await asyncio.sleep(300)
