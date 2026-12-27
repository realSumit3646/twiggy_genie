"""Twiggy: commerce API, MCP server, Genie chat and the web app in one FastAPI service."""

import importlib.util
import mimetypes
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from sqlalchemy.exc import DataError
from starlette.datastructures import MutableHeaders
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.middleware.gzip import GZipMiddleware
from starlette.routing import Route

from .commerce import CommerceError
from .config import ROOT, get_settings
from .group import create_tables as create_group_tables
from .mcp_server import mcp, mcp_asgi
from .routers import auth, group, ordering
from .seed import ensure_seeded


@asynccontextmanager
async def lifespan(_app: FastAPI):
    ensure_seeded()
    create_group_tables()
    async with mcp.session_manager.run():
        yield


app = FastAPI(title="Twiggy", version="1.0.0", lifespan=lifespan, docs_url="/api/docs", redoc_url=None,
              swagger_ui_oauth2_redirect_url=None, openapi_url="/api/openapi.json")

OPEN_PATHS = {"/mcp", "/.well-known/oauth-protected-resource/mcp", "/api/eval/token"}


class OpenCORS(CORSMiddleware):
    """Browser-based MCP clients on any website may call these paths with a bearer token. Cookies are never allowed.
    The rest of the API answers only our own pages."""

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http" and scope["path"] in OPEN_PATHS:
            await super().__call__(scope, receive, send)
        else:
            await self.app(scope, receive, send)


app.add_middleware(
    OpenCORS, allow_origins=["*"], allow_credentials=False, allow_methods=["GET", "POST", "DELETE"],
    allow_headers=["Authorization", "Content-Type", "Accept", "Last-Event-ID", "Mcp-Session-Id",
                   "Mcp-Protocol-Version", "Mcp-Method", "Mcp-Name"],
    expose_headers=["Mcp-Session-Id", "WWW-Authenticate"],
)


class Gzip(GZipMiddleware):
    """Smaller pages, scripts and JSON. Never for chat, order updates, sound or /mcp, which must arrive bit by bit,
    nor for pictures and video, which are compressed already."""

    async def __call__(self, scope, receive, send):
        path = scope.get("path", "")
        streams = path.startswith("/api/chat") or path.endswith("/events")
        text = path.endswith((".js", ".css", ".svg", ".html")) or "." not in path or path.startswith("/api/")
        if scope["type"] == "http" and text and not streams and path not in OPEN_PATHS:
            await super().__call__(scope, receive, send)
        else:
            await self.app(scope, receive, send)


if not os.environ.get("VERCEL"):  # Vercel compresses at its edge, with Brotli
    app.add_middleware(Gzip, minimum_size=1000, compresslevel=6)

CONTENT_POLICY = "; ".join((
    "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:",
    "media-src 'self' data: blob:", "font-src 'self' data:", "connect-src 'self'", "worker-src 'self' blob:",
    "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'"))


class SecurityHeaders:
    """Added to every response that does not set them itself."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        async def send_with_headers(message):
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                headers.setdefault("X-Content-Type-Options", "nosniff")
                headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
                docs = scope["path"] == "/api/docs"  # FastAPI's page loads its scripts from a public CDN
                headers.setdefault("Content-Security-Policy", "frame-ancestors 'none'" if docs else CONTENT_POLICY)
                if get_settings().public_url.startswith("https://"):
                    headers.setdefault("Strict-Transport-Security", "max-age=63072000; includeSubDomains")
            await send(message)

        await self.app(scope, receive, send_with_headers)


app.add_middleware(SecurityHeaders)


def _error(status: int, code: str, message: str, details: dict | None = None) -> JSONResponse:
    body = {"code": code, "message": message}
    if details:
        body["details"] = details
    return JSONResponse({"error": body}, status_code=status)


@app.exception_handler(CommerceError)
async def commerce_error(_request: Request, exc: CommerceError):
    return _error(exc.status, exc.code, exc.message, exc.details)


@app.exception_handler(StarletteHTTPException)  # FastAPI's own errors too, such as 405
async def http_error(_request: Request, exc: StarletteHTTPException):
    codes = {401: "UNAUTHENTICATED", 403: "FORBIDDEN", 404: "NOT_FOUND", 429: "TOO_MANY_REQUESTS"}
    return _error(exc.status_code, codes.get(exc.status_code, "ERROR"), str(exc.detail))


@app.exception_handler(RequestValidationError)
async def validation_error(_request: Request, exc: RequestValidationError):
    first = exc.errors()[0]
    where = ".".join(str(p) for p in first["loc"] if p != "body")
    return _error(422, "INVALID_INPUT", f"{where}: {first['msg'].removeprefix('Value error, ')}")


@app.exception_handler(DataError)
async def refused_by_the_database(_request: Request, _exc: DataError):
    """Postgres will not store some text, such as a null character. That is a mistake in the input, not in Twiggy."""
    return _error(422, "INVALID_INPUT", "That contains a value that cannot be saved. Please check it and try again.")


@app.get("/api/health")
def health():
    return {"ok": True}


app.include_router(auth.router)
app.include_router(ordering.router)
app.include_router(group.router)
if importlib.util.find_spec("backend.app.routers.chat"):
    from .routers import chat

    app.include_router(chat.router)


class _Forward:
    """Hands the untouched request to the MCP app, which has its own bearer-token middleware."""

    async def __call__(self, scope, receive, send):
        await mcp_asgi(scope, receive, send)


app.router.routes.append(Route("/mcp", endpoint=_Forward()))
app.router.routes.append(Route("/.well-known/oauth-protected-resource/mcp", endpoint=_Forward()))

DIST = (ROOT / "frontend" / "dist").resolve()
# Not every system knows these, and without them a photo would be sent as an unknown file.
mimetypes.add_type("image/webp", ".webp")
mimetypes.add_type("font/woff2", ".woff2")


@app.get("/{path:path}", include_in_schema=False)
def web_app(path: str):
    if path.startswith(("api/", ".well-known/")):
        raise HTTPException(404, "Not found.")
    try:
        target = (DIST / path).resolve()
        found = bool(path) and target.is_relative_to(DIST) and target.is_file()
    except (OSError, ValueError):  # a null character, or a name that is too long
        raise HTTPException(404, "Not found.") from None
    if path.startswith("assets/"):  # Vite puts a hash of the content in these names
        if not found:
            raise HTTPException(404, "Not found.")
        forever = "public, max-age=31536000, immutable"
        return FileResponse(target, headers={"Cache-Control": forever, "Vercel-CDN-Cache-Control": forever})
    if found:
        # Photos and fonts keep their names, so browsers ask again after a day. Vercel's copy ends with each deployment.
        return FileResponse(target, headers={
            "Cache-Control": "public, max-age=86400", "Vercel-CDN-Cache-Control": "public, max-age=31536000"})
    index = DIST / "index.html"
    if not index.is_file():
        raise HTTPException(404, "The web app has not been built. Run: npm --prefix frontend run build")
    return FileResponse(index, headers={"Cache-Control": "no-cache"})
