"""Internal service authentication."""

import hmac

from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

TOKEN_HEADER = b"x-internal-token"


class InternalTokenMiddleware:
    """Rejects unauthenticated /v1 requests before the body is read or validated."""

    def __init__(self, app: ASGIApp, token: str) -> None:
        self.app = app
        self.token = token.encode()

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and self._is_protected(scope["path"]):
            supplied = dict(scope["headers"]).get(TOKEN_HEADER, b"")
            if not hmac.compare_digest(supplied, self.token):
                response = JSONResponse({"detail": "Unauthorized"}, status_code=401)
                await response(scope, receive, send)
                return
        await self.app(scope, receive, send)

    @staticmethod
    def _is_protected(path: str) -> bool:
        return path == "/v1" or path.startswith("/v1/")
