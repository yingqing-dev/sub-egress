from datetime import UTC, datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from ..api_deps import get_current_admin
from ..db import get_db
from ..models import Node, Source, SourceUserGrant, User
from ..parsers.clash import extract_subscription_extra_info
from ..syncer import normalize_source_urls, sync_single_source
from .source_helpers import (
    SourceCreate,
    SourceUpdate,
    _mask_source_url,
    _normalize_share_scope,
    _normalize_tier,
    _sync_source_grants,
)

router = APIRouter()


@router.get("/api/admin/sources", summary="管理员获取平台共享源与全量源列表")
async def admin_list_sources(
    admin: Annotated[User, Depends(get_current_admin)],
    db: Annotated[AsyncSession, Depends(get_db)],
    scope: str = "shared"  # "shared" 或 "all"
):
    creator = aliased(User)
    if scope == "all":
        stmt = (
            select(Source, User.username, creator.username)
            .outerjoin(User, Source.owner_user_id == User.id)
            .outerjoin(creator, Source.created_by_user_id == creator.id)
            .where(Source.deleted_at.is_(None))
            .order_by(Source.is_shared.desc(), Source.id)
        )
        rows = (await db.execute(stmt)).all()
        source_ids = [s.id for s, _, _ in rows]
    else:
        stmt = select(Source, creator.username).outerjoin(creator, Source.created_by_user_id == creator.id).where(Source.is_shared.is_(True), Source.deleted_at.is_(None)).order_by(Source.id)
        rows = (await db.execute(stmt)).all()
        source_ids = [s.id for s, _ in rows]

    grant_map: dict[int, list[tuple[int, str]]] = {}
    if source_ids:
        g_res = await db.execute(
            select(SourceUserGrant.source_id, SourceUserGrant.user_id, User.username)
            .join(User, SourceUserGrant.user_id == User.id)
            .where(SourceUserGrant.source_id.in_(source_ids))
            .order_by(SourceUserGrant.user_id)
        )
        for sid, uid, g_uname in g_res.all():
            grant_map.setdefault(sid, []).append((uid, g_uname))

    def _serialize(s: Source, uname: str | None, creator_name: str | None) -> dict[str, Any]:
        extra = extract_subscription_extra_info(s.raw_content or "")
        grants = grant_map.get(s.id, [])
        is_local = s.source_type == "local_yaml" or (s.url or "").startswith("local://")
        is_own_private = (not s.is_shared) and (s.owner_user_id == admin.id)
        can_edit_row = bool(s.is_shared or is_own_private)
        return {
            "id": s.id,
            "name": s.name,
            # 他人私有源 URL 可能内嵌上游机场令牌，仅回传脱敏地址；共享源或管理员本人私有源回传完整内容以便编辑
            "url": s.url if can_edit_row else _mask_source_url(s.url),
            "source_type": s.source_type,
            "tier": s.tier,
            "share_scope": s.share_scope,
            "granted_user_ids": [uid for uid, _ in grants],
            "granted_usernames": [g_uname for _, g_uname in grants],
            "raw_content": s.raw_content if (can_edit_row and is_local) else None,
            "enabled": s.enabled,
            "status": s.status,
            "error_message": s.error_message,
            "node_count": s.node_count,
            "traffic_used": s.traffic_used,
            "traffic_total": s.traffic_total,
            "is_shared": bool(s.is_shared),
            "owner_user_id": s.owner_user_id,
            "created_by_user_id": s.created_by_user_id,
            "creator_username": creator_name,
            "owner_username": (uname or ("系统平台共享" if s.is_shared else "未知用户")) if scope == "all" else "平台共享",
            "can_edit": can_edit_row,
            "can_manage": bool(s.is_shared),
            "expire_at": s.expire_at.isoformat() if s.expire_at else None,
            "last_sync_at": s.last_sync_at.isoformat() if s.last_sync_at else None,
            "reset_info": extra.get("reset_info"),
            "remaining_text": extra.get("remaining_text")
        }

    if scope == "all":
        return [_serialize(s, uname, creator_name) for s, uname, creator_name in rows]
    return [_serialize(s, None, creator_name) for s, creator_name in rows]

@router.post("/api/admin/sources", summary="管理员创建平台共享源")
async def admin_create_source(
    payload: SourceCreate,
    admin: Annotated[User, Depends(get_current_admin)],
    db: Annotated[AsyncSession, Depends(get_db)]
):
    tier = _normalize_tier(payload.tier, default="standard")
    share_scope = _normalize_share_scope(payload.share_scope, default="all")
    src = Source(
        owner_user_id=None,
        created_by_user_id=admin.id,
        is_shared=True,
        name=payload.name.strip(),
        url=normalize_source_urls(payload.url),
        source_type=payload.source_type or "auto",
        tier=tier,
        share_scope=share_scope,
        raw_content=payload.raw_content
    )
    db.add(src)
    await db.flush()
    if share_scope == "selected":
        await _sync_source_grants(db, src.id, payload.granted_user_ids)
    await db.commit()
    await db.refresh(src)
    await sync_single_source(src.id, db)
    return {"status": "success", "id": src.id}

@router.put("/api/admin/sources/{source_id}", summary="管理员编辑共享源")
async def admin_update_source(
    source_id: int,
    payload: SourceUpdate,
    admin: Annotated[User, Depends(get_current_admin)],
    db: Annotated[AsyncSession, Depends(get_db)]
):
    stmt = select(Source).where(Source.id == source_id, Source.deleted_at.is_(None)).with_for_update()
    res = await db.execute(stmt)
    src = res.scalar_one_or_none()
    if not src:
        raise HTTPException(status_code=404, detail="Source not found")

    # 隐私保护铁律：管理员无权编辑租户的私有订阅源（涉及租户个人隐私）。私有源绝不可转化为公共源；若违规仅支持删除或刷新。
    if not src.is_shared:
        raise HTTPException(
            status_code=403,
            detail="管理员无权编辑租户私有订阅源（保护租户数据隐私）。私有源绝不可转化为公共源；若违规仅支持删除或刷新。"
        )

    if payload.is_shared is not None and not payload.is_shared:
        raise HTTPException(status_code=400, detail="平台共享源不可擅自变更为私有源")

    needs_sync = False
    if payload.name is not None:
        src.name = payload.name.strip()
    if payload.url is not None:
        new_url = normalize_source_urls(payload.url)
        if new_url != src.url:
            src.url = new_url
            needs_sync = True
    if payload.enabled is not None:
        src.enabled = payload.enabled
    if payload.raw_content is not None and payload.raw_content != src.raw_content:
        src.raw_content = payload.raw_content
        needs_sync = True
    if payload.tier is not None:
        new_tier = _normalize_tier(payload.tier)
        if new_tier != src.tier:
            src.tier = new_tier
            await db.execute(
                update(Node).where(Node.source_id == src.id).values(is_residential=(new_tier == "premium"))
            )
    if payload.share_scope is not None:
        src.share_scope = _normalize_share_scope(payload.share_scope)
    if src.share_scope == "all":
        await db.execute(delete(SourceUserGrant).where(SourceUserGrant.source_id == src.id))
    elif payload.granted_user_ids is not None:
        await _sync_source_grants(db, src.id, payload.granted_user_ids)

    await db.commit()
    if needs_sync:
        await sync_single_source(src.id, db)
    return {"status": "success"}

@router.delete("/api/admin/sources/{source_id}", summary="管理员删除共享源")
async def admin_delete_source(
    source_id: int,
    admin: Annotated[User, Depends(get_current_admin)],
    db: Annotated[AsyncSession, Depends(get_db)]
):
    stmt = select(Source).where(Source.id == source_id, Source.deleted_at.is_(None)).with_for_update()
    res = await db.execute(stmt)
    src = res.scalar_one_or_none()
    if not src:
        raise HTTPException(status_code=404, detail="Source not found")

    src.deleted_at = datetime.now(UTC)
    src.deleted_by_user_id = admin.id
    await db.commit()
    return {"status": "success"}

@router.post("/api/admin/sources/{source_id}/refresh", summary="管理员手动刷新共享源")
async def admin_refresh_source(
    source_id: int,
    admin: Annotated[User, Depends(get_current_admin)],
    db: Annotated[AsyncSession, Depends(get_db)]
):
    stmt = select(Source).where(Source.id == source_id, Source.deleted_at.is_(None)).with_for_update()
    res = await db.execute(stmt)
    src = res.scalar_one_or_none()
    if not src:
        raise HTTPException(status_code=404, detail="Source not found")

    success = await sync_single_source(source_id, db)
    if not success:
        res = await db.execute(stmt)
        src = res.scalar_one_or_none()
        err = src.error_message if src else "Unknown error"
        raise HTTPException(status_code=500, detail=f"Refresh failed: {err}")
    return {"status": "success"}


