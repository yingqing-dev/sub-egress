import asyncio
import logging
from datetime import UTC, datetime
from typing import Annotated

from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
)
from pydantic import BaseModel
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from ..api_deps import (
    get_current_user,
)
from ..builder import (
    extract_dynamic_groups,
)
from ..db import get_db
from ..models import (
    Node,
    Source,
    User,
)
from ..syncer import (
    ping_single_node,
)
from .source_helpers import visible_sources_condition

logger = logging.getLogger(__name__)
router = APIRouter()

# ==================== 节点与动态策略组大盘 API ====================

@router.get("/api/nodes", summary="获取平铺节点池与动态策略组")
async def list_nodes(
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)]
):
    stmt = (
        select(Node, Source.name.label("source_name"), Source.tier.label("source_tier"))
        .join(Source, Node.source_id == Source.id)
        .where(
            Source.enabled.is_(True),
            Source.deleted_at.is_(None),
            visible_sources_condition(user, exclude_user_disabled=True),
        )
        .order_by(Node.country_code, Node.id)
    )
    res = await db.execute(stmt)
    rows = res.all()

    nodes = []
    raw_nodes_for_groups = []
    for node, source_name, source_tier in rows:
        is_premium = source_tier == "premium"
        node_dict = {
            "id": node.id,
            "source_id": node.source_id,
            "source_name": source_name,
            "source_tier": source_tier,
            "original_name": node.original_name,
            "display_name": node.display_name,
            "node_type": node.node_type,
            "server": node.server,
            "port": node.port,
            "country_code": node.country_code,
            "country_flag": node.country_flag,
            "is_residential": is_premium,
            "latency": node.latency,
            "latency_status": node.latency_status,
            "latency_updated_at": node.latency_updated_at.isoformat() if node.latency_updated_at else None,
            "config_json": node.config_json
        }
        nodes.append(node_dict)
        raw_nodes_for_groups.append({
            **node.config_json,
            "display_name": node.display_name,
            "country_code": node.country_code,
            "source_tier": source_tier,
            "is_residential": is_premium,
        })

    dynamic_groups = extract_dynamic_groups(raw_nodes_for_groups)
    return {
        "total": len(nodes),
        "dynamic_groups": dynamic_groups,
        "nodes": nodes
    }


# ==================== 节点延迟测速 API ====================

class BatchPingPayload(BaseModel):
    node_ids: list[int] | None = None

@router.post("/api/nodes/{node_id}/ping", summary="测试单个节点网络握手延迟")
async def ping_node_endpoint(
    node_id: int,
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)]
):
    stmt = (
        select(Node)
        .join(Source, Node.source_id == Source.id)
        .where(
            Node.id == node_id,
            Source.enabled.is_(True),
            Source.deleted_at.is_(None),
            visible_sources_condition(user, exclude_user_disabled=True),
        )
    )
    res = await db.execute(stmt)
    node = res.scalar_one_or_none()
    if not node:
        raise HTTPException(status_code=404, detail="Node not found")
    
    result = await ping_single_node(node.server, node.port, node.node_type, config=node.config_json)
    node.latency = result["latency"]
    node.latency_status = result["status"]
    node.latency_updated_at = datetime.now(UTC)
    await db.commit()

    return {
        "node_id": node.id,
        "display_name": node.display_name,
        "server": node.server,
        "port": node.port,
        **result
    }

@router.post("/api/nodes/ping", summary="批量并发测试节点延迟")
async def batch_ping_nodes(
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
    payload: BatchPingPayload | None = None
):
    stmt = (
        select(Node)
        .join(Source, Node.source_id == Source.id)
        .where(
            Source.enabled.is_(True),
            Source.deleted_at.is_(None),
            visible_sources_condition(user, exclude_user_disabled=True),
        )
    )
    if payload and payload.node_ids:
        stmt = stmt.where(Node.id.in_(payload.node_ids))
    res = await db.execute(stmt)
    nodes = res.scalars().all()

    sem = asyncio.Semaphore(20)

    async def worker(node: Node):
        async with sem:
            res = await ping_single_node(node.server, node.port, node.node_type, timeout=2.5, config=node.config_json)
            return node.id, res

    tasks = [worker(n) for n in nodes]
    results = await asyncio.gather(*tasks)
    now = datetime.now(UTC)
    for nid, ping_res in results:
        await db.execute(
            update(Node)
            .where(Node.id == nid)
            .values(
                latency=ping_res["latency"],
                latency_status=ping_res["status"],
                latency_updated_at=now
            )
        )
    await db.commit()

    return {
        "total": len(results),
        "results": {str(nid): ping_res for nid, ping_res in results}
    }

