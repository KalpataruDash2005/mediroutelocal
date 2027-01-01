from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app

TOKEN = "test-internal-token"
NOW = datetime(2026, 3, 1, 10, 0, tzinfo=UTC)


def iso(minutes_ago: float = 0) -> str:
    return (NOW - timedelta(minutes=minutes_ago)).isoformat()


def facility(
    facility_id="f1", lat=0.0, lon=0.1, caps=None, status="accepting", age=5, receiving="none"
):
    caps = {"icu": "available"} if caps is None else caps
    return {
        "facilityId": facility_id,
        "name": f"Facility {facility_id}",
        "location": {"latitude": lat, "longitude": lon},
        "capabilities": [{"code": c, "status": s, "updatedAt": iso()} for c, s in caps.items()],
        "operationalStatus": None
        if status is None
        else {"status": status, "reportedAt": iso(age), "source": "operator"},
        "receivingStatus": receiving,
    }


def payload(*candidates, **overrides):
    return {
        "requestId": "r1",
        "simulation": True,
        "referenceTime": iso(),
        "objective": "eta",
        "origin": {"latitude": 0, "longitude": 0},
        "requiredCapabilities": ["icu"],
        "statusFreshnessMinutes": 30,
        "candidates": list(candidates),
        **overrides,
    }


@pytest.fixture(scope="session")
def client():
    with TestClient(create_app(Settings(token=TOKEN)), headers={"X-Internal-Token": TOKEN}) as c:
        yield c


@pytest.fixture
def run(client):
    def _run(*candidates, **overrides):
        response = client.post("/v1/medical/evaluate", json=payload(*candidates, **overrides))
        assert response.status_code == 200, response.text
        return response.json()

    return _run
