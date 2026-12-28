import json

import pytest
from conftest import TOKEN, facility, payload
from fastapi.testclient import TestClient

from app.core.config import ConfigError, Settings, load_settings
from app.main import create_app


def test_health_is_open():
    anonymous = TestClient(create_app(Settings(token=TOKEN)))
    assert anonymous.get("/health").json() == {"status": "ok"}


@pytest.mark.parametrize("path", ["/v1/medical/evaluate", "/v1/simulate"])
@pytest.mark.parametrize("headers", [{}, {"X-Internal-Token": "wrong"}, {"X-Internal-Token": ""}])
def test_auth_required(path, headers):
    anonymous = TestClient(create_app(Settings(token=TOKEN)))
    assert anonymous.post(path, json={}, headers=headers).status_code == 401
    # Unauthenticated callers learn nothing about validation.
    assert anonymous.post(path, content=b"{not json", headers=headers).status_code == 401


def test_non_ascii_token_is_rejected_not_crashing():
    anonymous = TestClient(create_app(Settings(token=TOKEN)))
    response = anonymous.post("/v1/simulate", json={}, headers={"X-Internal-Token": b"\xff\xfe"})
    assert response.status_code == 401


@pytest.mark.parametrize("value", [None, "", "   "])
def test_refuses_to_start_without_token(monkeypatch, value):
    if value is None:
        monkeypatch.delenv("OPTIMIZATION_TOKEN", raising=False)
    else:
        monkeypatch.setenv("OPTIMIZATION_TOKEN", value)
    with pytest.raises(ConfigError):
        create_app()


def test_token_loaded_from_env_and_redacted(monkeypatch):
    monkeypatch.setenv("OPTIMIZATION_TOKEN", "s3cret-value")
    assert load_settings().token == "s3cret-value"
    assert "s3cret-value" not in repr(load_settings())


def mutate(path, value):
    body = payload(facility())
    target = body
    for key in path[:-1]:
        target = target[key]
    target[path[-1]] = value
    return body


@pytest.mark.parametrize(
    ("path", "value"),
    [
        (["origin", "latitude"], 90.1),
        (["origin", "longitude"], -180.1),
        (["candidates", 0, "location", "latitude"], -91),
        (["candidates", 0, "location", "longitude"], 181),
        (["referenceTime"], "2026-03-01T10:00:00"),
        (["candidates", 0, "operationalStatus", "reportedAt"], "2026-03-01T10:00:00"),
        (["candidates", 0, "capabilities", 0, "updatedAt"], "2026-03-01T10:00:00"),
        (["requiredCapabilities"], []),
        (["requiredCapabilities"], [""]),
        (["requiredCapabilities"], [f"c{i}" for i in range(51)]),
        (["candidates"], [facility("dup"), facility("dup")]),
        (["candidates"], [facility(str(i)) for i in range(501)]),
        (
            ["candidates", 0, "capabilities"],
            payload(facility())["candidates"][0]["capabilities"] * 2,
        ),
        (["candidates", 0, "receivingStatus"], "maybe"),
        (["objective"], "cost"),
        (["statusFreshnessMinutes"], 0),
        (["requestId"], ""),
    ],
)
def test_validation(client, path, value):
    response = client.post("/v1/medical/evaluate", json=mutate(path, value))
    assert response.status_code == 422, response.text
    assert response.json()["detail"]


@pytest.mark.parametrize("number", ["NaN", "Infinity"])
def test_non_finite_coordinates(client, number):
    raw = json.dumps(payload(facility())).replace('"latitude": 0,', f'"latitude": {number},', 1)
    assert number in raw
    response = client.post(
        "/v1/medical/evaluate", content=raw, headers={"Content-Type": "application/json"}
    )
    assert response.status_code == 422


def test_duplicate_requirements_deduped(run):
    body = run(facility(caps={}), requiredCapabilities=["icu", "icu"])
    assert len(body["excluded"][0]["reasons"]) == 1


def test_simulate_deterministic(client):
    request = {"seed": 42, "facilityCount": 20}
    first = client.post("/v1/simulate", json=request)
    assert first.status_code == 200, first.text
    assert client.post("/v1/simulate", json=request).content == first.content
    body = first.json()
    assert body["isSimulated"] is True
    result = body["result"]
    assert len(result["ranked"]) + len(result["excluded"]) == 20
    other = client.post("/v1/simulate", json={"seed": -42, "facilityCount": 20}).json()
    assert other["scenario"]["candidates"] != body["scenario"]["candidates"]


def test_simulate_scenario_is_a_valid_evaluate_request(client):
    body = client.post("/v1/simulate", json={"seed": 7, "facilityCount": 50}).json()
    replay = client.post("/v1/medical/evaluate", json=body["scenario"]).json()
    assert replay["ranked"] == body["result"]["ranked"]
    assert replay["excluded"] == body["result"]["excluded"]


@pytest.mark.parametrize("count", [0, 51])
def test_simulate_bounds(client, count):
    assert client.post("/v1/simulate", json={"seed": 1, "facilityCount": count}).status_code == 422
