"""Application factory. Run with: uvicorn app.main:create_app --factory"""

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from app.api import health, medical
from app.core.config import Settings, load_settings
from app.core.engine import ENGINE_VERSION
from app.core.security import InternalTokenMiddleware


async def _validation_error(_: Request, error: RequestValidationError) -> JSONResponse:
    # Input values are not echoed back (NaN would also break JSON encoding).
    detail = [{"type": e["type"], "loc": list(e["loc"]), "msg": e["msg"]} for e in error.errors()]
    return JSONResponse({"detail": detail}, status_code=422)


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or load_settings()
    app = FastAPI(
        title="MediRoute optimization service",
        version=ENGINE_VERSION,
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )
    app.add_middleware(InternalTokenMiddleware, token=settings.token)
    app.add_exception_handler(RequestValidationError, _validation_error)
    app.include_router(health.router)
    app.include_router(medical.router)
    return app
