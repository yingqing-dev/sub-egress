import logging
import urllib.parse

from fastapi import (
    APIRouter,
    HTTPException,
)
from pydantic import BaseModel
from sqlalchemy import delete, exists, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..models import (
    Source,
    SourceUserGrant,
    User,
)
from ..syncer import (
    split_source_urls,
)

logger = logging.getLogger(__name__)


logger = logging.getLogger(__name__)
router = APIRouter()

# ==================== 管理员平台共享源管控 API ====================

VALID_SOURCE_TIERS = {"standard", "premium"}
VALID_SHARE_SCOPES = {"all", "selected"}


def _normalize_tier(tier: str | None, default: str = "standard") -> str:
    val = (tier or default).strip().lower()
    if val not in VALID_SOURCE_TIERS:
        raise HTTPException(status_code=400, detail="源等级只能是 standard 或 premium")
    return val


def _normalize_share_scope(share_scope: str | None, default: str = "all") -> str:
    val = (share_scope or default).strip().lower()
    if val not in VALID_SHARE_SCOPES:
        raise HTTPException(status_code=400, detail="可见范围只能是 all 或 selected")
    return val


def _mask_single_url(url: str) -> str:
    if url.startswith("local://"):
        return url
    try:
        parsed = urllib.parse.urlsplit(url)
        if parsed.scheme and parsed.netloc:
            return f"{parsed.scheme}://{parsed.netloc}/***"
    except ValueError:
        pass
    return url.split("?", 1)[0].split("#", 1)[0][:128] + "***"


def _mask_source_url(url: str | None) -> str:
    """Hide credentials/path in subscription URL(s) while keeping scheme+host for display."""
    if not url:
        return ""
    urls = split_source_urls(url)
    if not urls:
        return ""
    return "\n".join(_mask_single_url(item) for item in urls)


def visible_sources_condition(
    user: User,
    *,
    exclude_user_disabled: bool = False,
    require_shared_enabled: bool = False,
):
    """Build SQLAlchemy filter for sources visible to a user (shared scope/ACL + own private)."""
    grant_exists = exists().where(
        SourceUserGrant.source_id == Source.id,
        SourceUserGrant.user_id == user.id,
    )
    shared_cond = (Source.is_shared.is_(True)) & ((Source.share_scope == "all") | grant_exists)
    if require_shared_enabled:
        shared_cond = shared_cond & (Source.enabled.is_(True))
    if exclude_user_disabled:
        disabled_ids = user.get_disabled_shared_source_ids()
        if disabled_ids:
            shared_cond = shared_cond & (~Source.id.in_(disabled_ids))
    private_cond = (Source.is_shared.is_(False)) & (Source.owner_user_id == user.id)
    return shared_cond | private_cond


async def _sync_source_grants(db: AsyncSession, source_id: int, granted_user_ids: list[int] | None):
    await db.execute(delete(SourceUserGrant).where(SourceUserGrant.source_id == source_id))
    unique_ids = sorted({int(uid) for uid in (granted_user_ids or [])})
    if not unique_ids:
        return
    existing_res = await db.execute(select(User.id).where(User.id.in_(unique_ids)))
    existing_ids = set(existing_res.scalars().all())
    missing = set(unique_ids) - existing_ids
    if missing:
        raise HTTPException(status_code=400, detail="白名单中包含不存在的用户")
    for uid in unique_ids:
        db.add(SourceUserGrant(source_id=source_id, user_id=uid))


class SourceCreate(BaseModel):
    name: str
    url: str
    source_type: str | None = "auto"
    raw_content: str | None = None
    is_shared: bool | None = False
    tier: str | None = None
    share_scope: str | None = None
    granted_user_ids: list[int] | None = None

class SourceUpdate(BaseModel):
    name: str | None = None
    url: str | None = None
    enabled: bool | None = None
    raw_content: str | None = None
    is_shared: bool | None = None
    tier: str | None = None
    share_scope: str | None = None
    granted_user_ids: list[int] | None = None

