"""Seeded synthetic scenarios. Every value is invented demo data."""

import random
from datetime import UTC, datetime, timedelta

from app.schemas.common import Coordinates
from app.schemas.medical import (
    Capability,
    EvaluateRequest,
    FacilityCandidate,
    OperationalStatus,
)

# Fixed so that a seed always yields the same scenario and result.
SIMULATION_EPOCH = datetime(2026, 1, 1, 12, 0, tzinfo=UTC)
CAPABILITY_CODES = ("emergency_department", "icu", "trauma_care", "cardiac_care", "stroke_care")
_CENTER = (22.3072, 73.1812)  # Vadodara


def build_scenario(seed: int, facility_count: int) -> EvaluateRequest:
    # A string seed keeps negative and positive seeds distinct.
    rng = random.Random(str(seed))

    def point(spread: float) -> Coordinates:
        return Coordinates(
            latitude=round(_CENTER[0] + rng.uniform(-spread, spread), 6),
            longitude=round(_CENTER[1] + rng.uniform(-spread, spread), 6),
        )

    def facility(index: int) -> FacilityCandidate:
        location = point(0.15)
        capabilities = [
            Capability(
                code=code,
                status=rng.choices(("available", "unavailable", "unknown"), (7, 2, 1))[0],
                updated_at=SIMULATION_EPOCH - timedelta(minutes=rng.randint(0, 1440)),
            )
            for code in CAPABILITY_CODES
            if rng.random() < 0.85
        ]
        report = None
        if rng.random() < 0.9:
            report = OperationalStatus(
                status=rng.choices(("accepting", "limited", "not_accepting"), (6, 3, 1))[0],
                reported_at=SIMULATION_EPOCH - timedelta(minutes=rng.randint(0, 90)),
                source="simulated",
            )
        return FacilityCandidate(
            facility_id=f"sim-facility-{index:02d}",
            name=f"Simulated Facility {index:02d}",
            location=location,
            capabilities=capabilities,
            operational_status=report,
            receiving_status=rng.choices(("none", "pending", "accepted", "declined"), (6, 2, 1, 1))[
                0
            ],
        )

    return EvaluateRequest(
        request_id=f"sim-{seed}",
        simulation=True,
        reference_time=SIMULATION_EPOCH,
        objective="eta",
        origin=point(0.05),
        required_capabilities=rng.sample(CAPABILITY_CODES, k=rng.randint(1, 2)),
        status_freshness_minutes=30,
        candidates=[facility(i) for i in range(1, facility_count + 1)],
    )
