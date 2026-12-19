import asyncio
import logging
import ssl
import time
from datetime import UTC, datetime
from typing import Any

import certifi
from sqlalchemy import select, update

from .db import AsyncSessionLocal
from .models import Node, Source

logger = logging.getLogger(__name__)

_TLS_MANDATORY_TYPES = {"anytls", "trojan"}
_TLS_OPTIONAL_TCP_TYPES = {"vless", "vmess", "http", "https"}
_SSL_VERIFY_CONTEXT: ssl.SSLContext | None = None



def _get_ssl_verify_context() -> ssl.SSLContext:
    global _SSL_VERIFY_CONTEXT
    if _SSL_VERIFY_CONTEXT is None:
        _SSL_VERIFY_CONTEXT = ssl.create_default_context(cafile=certifi.where())
    return _SSL_VERIFY_CONTEXT


def _resolve_tls_verify_sni(host: str, node_type: str, config: dict[str, Any] | None) -> str | None:
    """判断节点是否需要在测速时执行标准 TLS 证书握手校验，返回应使用的 SNI（无需校验时返回 None）。"""
    if not isinstance(config, dict):
        return None
    if config.get("skip-cert-verify"):
        return None
    if config.get("reality-opts"):
        return None
    ntype = (node_type or "").strip().lower()
    requires_tls = ntype in _TLS_MANDATORY_TYPES or (
        ntype in _TLS_OPTIONAL_TCP_TYPES and bool(config.get("tls"))
    )
    if not requires_tls:
        return None
    sni = str(config.get("sni") or config.get("servername") or host or "").strip()
    return sni or None


async def ping_single_node(
    host: str,
    port: int,
    node_type: str,
    timeout: float = 2.5,
    config: dict[str, Any] | None = None,
) -> dict[str, Any]:
    if node_type.lower() == "tailscale" or not host or port <= 0:
        return {"latency": None, "status": "ok", "error": None}
    sni = _resolve_tls_verify_sni(host, node_type, config)
    t0 = time.perf_counter()
    try:
        if sni:
            reader, writer = await asyncio.wait_for(
                asyncio.open_connection(host, port, ssl=_get_ssl_verify_context(), server_hostname=sni),
                timeout=timeout,
            )
        else:
            reader, writer = await asyncio.wait_for(asyncio.open_connection(host, port), timeout=timeout)
        rtt = (time.perf_counter() - t0) * 1000.0
        writer.close()
        try:
            await writer.wait_closed()
        except Exception as exc:
            logger.debug("Connection close failed (error=%s)", type(exc).__name__)
        return {"latency": round(rtt, 1), "status": "ok", "error": None}
    except ssl.SSLCertVerificationError as e:
        detail = getattr(e, "verify_message", None) or str(e)
        return {"latency": None, "status": "tls_error", "error": f"TLS cert verify failed: {detail}"}
    except ssl.SSLError as e:
        return {"latency": None, "status": "tls_error", "error": f"TLS handshake failed: {e}"}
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
            stmt = (
                select(Node.id, Node.server, Node.port, Node.node_type, Node.config_json)
                .join(Source, Node.source_id == Source.id)
                .where(Node.source_id == source_id, Source.deleted_at.is_(None))
            )
            res = await session.execute(stmt)
            node_items = res.all()
            if not node_items:
                return

            sem = asyncio.Semaphore(concurrency)

            async def worker(nid: int, host: str, port: int, ntype: str, cfg: dict[str, Any] | None):
                async with sem:
                    ping_res = await ping_single_node(host, port, ntype, timeout=timeout, config=cfg)
                    return nid, ping_res

            results = await asyncio.gather(*(worker(nid, s, p, t, cfg) for nid, s, p, t, cfg in node_items))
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
        stmt = (
            select(Node.id, Node.server, Node.port, Node.node_type, Node.config_json)
            .join(Source, Node.source_id == Source.id)
            .where(Source.deleted_at.is_(None))
        )
        res = await session.execute(stmt)
        node_items = res.all()
        if not node_items:
            return

        sem = asyncio.Semaphore(concurrency)

        async def worker(nid: int, host: str, port: int, ntype: str, cfg: dict[str, Any] | None):
            async with sem:
                ping_res = await ping_single_node(host, port, ntype, timeout=timeout, config=cfg)
                return nid, ping_res

        results = await asyncio.gather(*(worker(nid, s, p, t, cfg) for nid, s, p, t, cfg in node_items))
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
