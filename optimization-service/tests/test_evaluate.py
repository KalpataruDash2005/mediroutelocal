import pytest
from conftest import facility, payload


def codes(entry):
    return [r["code"] for r in entry["reasons"]]


def ids(entries):
    return [e["facilityId"] for e in entries]


@pytest.mark.parametrize(
    ("kwargs", "code"),
    [
        ({"caps": {}}, "MISSING_CAPABILITY"),
        ({"caps": {"icu": "unavailable"}}, "CAPABILITY_UNAVAILABLE"),
        ({"caps": {"icu": "unknown"}}, "CAPABILITY_UNKNOWN"),
        ({"status": "not_accepting"}, "NOT_ACCEPTING"),
        ({"receiving": "declined"}, "DECLINED"),
        ({"receiving": "withdrawn"}, "WITHDRAWN"),
    ],
)
def test_each_exclusion_code(run, kwargs, code):
    body = run(facility(**kwargs))
    assert body["status"] == "infeasible"
    assert body["ranked"] == []
    assert codes(body["excluded"][0]) == [code]
    assert body["excluded"][0]["reasons"][0]["message"]


def test_all_reasons_reported(run):
    body = run(
        facility(caps={"icu": "unknown"}, status="not_accepting", receiving="declined"),
        requiredCapabilities=["icu", "trauma_care"],
    )
    assert codes(body["excluded"][0]) == [
        "CAPABILITY_UNKNOWN",
        "MISSING_CAPABILITY",
        "NOT_ACCEPTING",
        "DECLINED",
    ]


@pytest.mark.parametrize(
    "bad",
    [{"caps": {}}, {"status": "not_accepting"}, {"receiving": "declined"}],
)
def test_hard_constraint_beats_proximity(run, bad):
    body = run(facility("near", lon=0.0001, **bad), facility("far", lon=1.0))
    assert ids(body["ranked"]) == ["far"]
    assert ids(body["excluded"]) == ["near"]


def test_stale_not_accepting_still_blocks(run):
    assert codes(run(facility(status="not_accepting", age=10000))["excluded"][0]) == [
        "NOT_ACCEPTING"
    ]


def test_no_candidates_is_infeasible(run):
    body = run()
    assert (body["status"], body["ranked"], body["excluded"]) == ("infeasible", [], [])


@pytest.mark.parametrize(
    ("age", "state"),
    [
        (0, "fresh"),
        (30, "fresh"),
        (30.02, "stale"),
        (5000, "stale"),
        (-2, "fresh"),
        (-2.02, "unknown"),
        (-1440, "unknown"),
    ],
)
def test_freshness_boundaries(run, age, state):
    entry = run(facility(age=age))["ranked"][0]
    assert entry["availability"]["state"] == state
    text = " ".join(entry["explanation"])
    if state == "stale":
        assert "Stale report" in text
    if state == "unknown":
        assert "cannot be verified" in text


def test_no_report_and_unknown_status_are_never_fresh(run):
    body = run(facility("none", status=None), facility("unk", status="unknown", age=0))
    for entry in body["ranked"]:
        assert entry["availability"]["state"] == "unknown"
        assert entry["availability"]["status"] == "unknown"
    by_id = {e["facilityId"]: e for e in body["ranked"]}
    assert by_id["none"]["availability"]["reportedAt"] is None
    assert by_id["none"]["availability"]["source"] is None


def test_ranking_selectable_and_labels(run):
    body = run(
        facility("c", lon=0.3, receiving="accepted"),
        facility("a", lon=0.1, receiving="pending"),
        facility("b", lon=0.2),
    )
    assert ids(body["ranked"]) == ["a", "b", "c"]
    assert [e["rank"] for e in body["ranked"]] == [1, 2, 3]
    assert [e["selectable"] for e in body["ranked"]] == [False, False, True]
    assert body["isSimulated"] is True
    assert body["routeProvider"]["name"] == "demo-straight-line"
    assert body["routeProvider"]["type"] == "simulated"
    assert "fastest" not in str(body).lower()
    assert "traffic-free" not in str(body).lower()


def test_estimate_values(run):
    # One degree of longitude on the equator is 111.195 km; x1.3 at 40 km/h.
    entry = run(facility(lon=1.0))["ranked"][0]
    assert entry["distanceKm"] == pytest.approx(144.55, abs=0.01)
    assert entry["etaMinutes"] == pytest.approx(216.8, abs=0.1)


def test_distance_objective(run):
    body = run(facility("far", lon=0.2), facility("near", lon=0.1), objective="distance")
    assert body["objective"] == "distance"
    assert ids(body["ranked"]) == ["near", "far"]


def test_tie_break_by_freshness_then_status_then_id(run):
    facilities = [
        facility("a", age=100),
        facility("b", status="limited"),
        facility("d"),
        facility("c"),
    ]
    expected = ["c", "d", "b", "a"]
    assert ids(run(*facilities)["ranked"]) == expected
    assert ids(run(*reversed(facilities))["ranked"]) == expected


ROAD = {"name": "osrm", "description": "test roads"}


def test_supplied_road_figures_decide_the_order(run):
    near = facility("near", lon=0.0001)
    far = facility("far", lon=1.0)
    near["road"] = {"distanceMeters": 9000, "durationSeconds": 900}
    far["road"] = {"distanceMeters": 4000, "durationSeconds": 300}
    body = run(near, far, roadSource=ROAD)
    assert ids(body["ranked"]) == ["far", "near"]
    assert body["ranked"][0]["etaMinutes"] == 5.0
    assert body["routeProvider"] == {**ROAD, "type": "road"}


def test_partial_road_figures_are_rejected(client):
    measured = facility("a")
    measured["road"] = {"distanceMeters": 1, "durationSeconds": 1}
    for candidates, source in (([measured, facility("b")], ROAD), ([measured], None)):
        body = payload(*candidates, roadSource=source)
        assert client.post("/v1/medical/evaluate", json=body).status_code in (400, 422)
