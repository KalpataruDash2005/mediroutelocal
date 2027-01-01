import random
from datetime import UTC, datetime
from pathlib import Path

from app.algorithms.selection import order_key, select_best
from app.core.freshness import freshness_state
from app.core.routing import StraightLineProvider
from app.models.domain import Candidate, Evaluated, GeoPoint, RouteEstimate, Violation

ORIGIN = GeoPoint(0, 0)


def option(key, preference, violations=()):
    return Evaluated(Candidate(key, ORIGIN, None), RouteEstimate(0, 0), violations, preference)


def test_solver_matches_sorting():
    rng = random.Random(1)
    for _ in range(50):
        options = [
            option(
                f"k{i:02d}",
                (rng.randint(0, 3), rng.randint(0, 10**8)),
                (Violation("X", "x"),) if rng.random() < 0.3 else (),
            )
            for i in range(rng.randint(1, 12))
        ]
        feasible = [o for o in options if o.feasible]
        best = select_best(options)
        assert best is (min(feasible, key=order_key) if feasible else None)


def test_solver_infeasible_and_empty():
    assert select_best([]) is None
    assert select_best([option("a", (1,), (Violation("X", "x"),))]) is None


def test_missing_timestamp_is_unknown():
    assert freshness_state(None, datetime(2026, 1, 1, tzinfo=UTC), 30) == "unknown"


def test_provider_antipodes_and_same_point():
    provider = StraightLineProvider()
    assert provider.estimate(ORIGIN, ORIGIN) == RouteEstimate(0, 0)
    assert provider.estimate(ORIGIN, GeoPoint(0, 180)).distance_meters > 20_000_000


def test_core_is_vertical_neutral():
    app = Path(__file__).parents[1] / "app"
    words = ("facility", "hospital", "patient", "medical", "ambulance", "capability")
    for folder in ("core", "algorithms", "models", "utils"):
        for source in (app / folder).glob("*.py"):
            text = source.read_text(encoding="utf-8").lower()
            assert not [w for w in words if w in text], source.name
