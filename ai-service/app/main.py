"""FastAPI entry point.  Run:  uvicorn app.main:app --reload --port 8000"""
from __future__ import annotations

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from app.api.errors import ApiError
from app.api.routes import router
from app.api.simulation_routes import simulation_router

app = FastAPI(
    title="AI Emergency Response Simulator: AI service",
    version="0.1.0",
    description=(
        "Route planning and dispatch recommendations on a synthetic city. "
        "Simulation estimates only; not a real emergency dispatch system."
    ),
)
app.include_router(router)
app.include_router(simulation_router)


@app.exception_handler(ApiError)
async def handle_api_error(_: Request, exc: ApiError) -> JSONResponse:
    return JSONResponse(status_code=exc.status_code,
                        content={"error": exc.error, "detail": exc.detail})


@app.exception_handler(RequestValidationError)
async def handle_validation_error(_: Request, exc: RequestValidationError) -> JSONResponse:
    errors = [
        {"loc": [str(p) for p in e["loc"]], "msg": e["msg"], "type": e["type"]}
        for e in exc.errors()
    ]
    return JSONResponse(status_code=422, content={"error": "invalid_request", "detail": errors})
