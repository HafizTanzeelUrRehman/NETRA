# This file builds the API and starts its background services.
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from backend.env_config import load_project_env

# Load local settings before other backend modules read them.
load_project_env()

from backend.database import init_db
from backend.routers import (
    devices,
    topology,
    alerts,
    faults,
    analytics,
    auth,
    reports,
    projects,
    ipam,
)


# Starts database jobs and collectors then closes them at shutdown.
@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    yield


app = FastAPI(
    title="NETRA API",
    description=(
        "Network Topology and Resource Analyzer - REST API backend for Device Management, "
        "Packet Tracer import and topology simulation"
    ),
    version="2.0.0",
    lifespan=lifespan,
)

# Configure CORS for local development
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Register routers
app.include_router(auth.router)
app.include_router(devices.router)
app.include_router(topology.router)
app.include_router(alerts.router)
app.include_router(faults.router)
app.include_router(analytics.router)
app.include_router(reports.router)
app.include_router(projects.router)
app.include_router(ipam.router)


@app.get("/api/health", tags=["system"])
def health_check():
    """Service health and readiness check."""
    return {
        "status": "healthy",
        "service": "NETRA Backend",
        "phases": [
            "Phase 1 (Device Management)",
            "Phase 2 (ICMP Monitoring)",
            "Phase 3 (SNMP Resources)",
            "Phase 4 (NetworkX Topology)",
            "Phase 5 (Analytics, Faults & Alerts)",
            "Phase 6 (Security & Reports)"
        ]
    }


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("backend.main:app", host="127.0.0.1", port=8000, reload=True)
