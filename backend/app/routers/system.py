import logging
import os
from datetime import UTC, datetime
from pathlib import Path

from fastapi import (
    APIRouter,
    Response,
)
from fastapi.responses import FileResponse

from ..version import VERSION

logger = logging.getLogger(__name__)


logger = logging.getLogger(__name__)
router = APIRouter()

@router.get("/health")
async def health_check():
    return {"status": "ok", "service": "sub-egress", "version": VERSION, "timestamp": datetime.now(UTC).isoformat()}

@router.get("/api/version", summary="获取服务版本号")
async def get_version():
    return {"version": VERSION}

@router.get("/favicon.ico", include_in_schema=False)
async def favicon_ico():
    fav = Path(os.getenv("FRONTEND_DIR", "/frontend")) / "favicon.ico"
    if not fav.exists():
        fav = Path(__file__).resolve().parent.parent.parent / "frontend" / "favicon.ico"
    if fav.exists():
        return FileResponse(fav, media_type="image/x-icon")
    return Response(status_code=404)
