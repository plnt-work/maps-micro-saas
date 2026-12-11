"""FastAPI surface — slice 1 mounts only the web WebSocket channel.

Run:
    uvicorn surface.app:app --reload --port 8080
"""
from __future__ import annotations

import os

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from channels.web_ws import router as web_ws_router
from surface.admin import router as admin_router
from surface.admin_v2 import router as admin_v2_router, marketplace_router
from surface.reservations import router as reservations_router
from surface.docs_upload import router as docs_upload_router
from surface.onboard import router as onboard_router
from surface.discovery import router as discovery_router
from surface.payments import router as payments_router
from surface.storefront import router as storefront_router
from surface.web_shell import mount_web, router as web_shell_router, web_dist


def create_app() -> FastAPI:
    from surface.admin import dev_open

    # Sign ins are signed with this secret, and a guest's bookings are found
    # by an id derived from it. Without it both would be lost at each restart.
    if not dev_open() and not os.environ.get("PLNT_CLOUD_SESSION_SECRET"):
        raise RuntimeError(
            "PLNT_CLOUD_SESSION_SECRET is not set. Set it to a long random value "
            "(or PLNT_CLOUD_DEV_OPEN=1 on a developer's own machine)."
        )

    # The list of every route is a developer's tool; the public gets no map of the API.
    docs = {} if dev_open() else {"docs_url": None, "redoc_url": None, "openapi_url": None}
    app = FastAPI(
        title="plnt-cloud",
        version="0.1.0",
        description="Multi-tenant micro-agent platform — slice 1 surface",
        **docs,
    )

    # CORS allow-list. Comma-separated. Add the Cloudflare tunnel hostname
    # (e.g. https://api.dev.<your-zone>) here so the mobile app and any
    # tunnel-routed callers can hit the surface without code edits.
    allow_origins = os.environ.get(
        "CORS_ORIGINS",
        "http://localhost:5173,http://127.0.0.1:5173,http://localhost:8080",
    ).split(",")
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[o.strip() for o in allow_origins if o.strip()],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    # Per-IP rate limiting (abuse protection). Tunable via PLNT_CLOUD_HTTP_RATE.
    from surface.ratelimit import rate_limit_middleware
    app.middleware("http")(rate_limit_middleware)

    if web_dist() is None:
        @app.get("/")
        def root() -> dict[str, str]:
            """Friendly landing for anyone who opens the API host directly — this
            port is the JSON API, not the web app."""
            return {
                "service": "plnt-cloud API",
                "note": "This is the JSON API. The web app runs at http://localhost:5173/atlas",
                "health": "/v1/health",
                "docs": "/docs",
            }

    @app.get("/v1/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/v1/skills")
    def skills() -> dict[str, list[str]]:
        """List the micro-agent roles shipped with this build."""
        from microagents.loader import list_skills
        return {"skills": list_skills()}

    app.include_router(web_ws_router)
    app.include_router(admin_router)
    app.include_router(admin_v2_router)
    app.include_router(marketplace_router)
    app.include_router(reservations_router)
    app.include_router(docs_upload_router)
    app.include_router(discovery_router)
    app.include_router(onboard_router)
    app.include_router(payments_router)
    app.include_router(storefront_router)
    app.include_router(web_shell_router)
    mount_web(app)
    return app


app = create_app()
