"""Medical adapter: maps facility data onto the vertical-neutral engine."""

from datetime import datetime

from app.core.engine import ENGINE_VERSION, evaluate_destinations
from app.core.freshness import freshness_state, is_future_dated
from app.core.routing import RouteProvider, SuppliedRoadProvider
from app.models.domain import Candidate, Evaluated, GeoPoint, RouteEstimate
from app.schemas.common import Coordinates, RouteProviderInfo
from app.schemas.medical import (
    Availability,
    EvaluateRequest,
    EvaluateResponse,
    ExcludedFacility,
    ExclusionReason,
    FacilityCandidate,
    RankedFacility,
)
from app.services.medical.constraints import (
    not_refusing,
    receiver_not_refused,
    required_capabilities,
)

# Tie-breakers only: they order facilities whose route estimates are identical.
_FRESHNESS_ORDER = {"fresh": 0, "stale": 1, "unknown": 2}
_STATUS_ORDER = {"accepting": 0, "limited": 1, "unknown": 2, "not_accepting": 3}

_ASSUMPTIONS = [
    "Ranking uses the chosen route objective; freshness and reported status only break exact ties.",
    "Only capabilities reported as available satisfy a requirement.",
    "A ranked facility has not accepted the patient unless its receiving status is accepted.",
    "Results are decision support and are not a clinical or dispatch decision.",
]

_RECEIVING_TEXT = {
    "none": "No receiving request has been sent.",
    "pending": "A receiving request is pending; the facility has not accepted.",
    "accepted": "The facility accepted the receiving request.",
    "expired": "The previous receiving request expired without acceptance.",
    "cancelled": "The previous receiving request was cancelled.",
}


def _point(value: Coordinates) -> GeoPoint:
    return GeoPoint(value.latitude, value.longitude)


def availability_of(
    facility: FacilityCandidate, reference_time: datetime, max_age_minutes: int
) -> Availability:
    report = facility.operational_status
    if report is None:
        return Availability(state="unknown", status="unknown", reported_at=None, source=None)
    state = freshness_state(report.reported_at, reference_time, max_age_minutes)
    if report.status == "unknown":
        state = "unknown"
    return Availability(
        state=state, status=report.status, reported_at=report.reported_at, source=report.source
    )


def _availability_text(availability: Availability, reference_time: datetime) -> str:
    reported_at = availability.reported_at
    if reported_at is None:
        return "No operational status has been reported; availability is unknown."
    if is_future_dated(reported_at, reference_time):
        return (
            f"The '{availability.status}' report is dated in the future and cannot be "
            "verified; availability is unknown."
        )
    if availability.status == "unknown":
        return "The latest report does not state availability; it is unknown."
    age = max(0, int((reference_time - reported_at).total_seconds() // 60))
    if availability.state == "stale":
        return (
            f"Stale report: '{availability.status}' was reported {age} minutes ago and "
            "is not current confirmation."
        )
    return f"Reported '{availability.status}' {age} minutes ago."


def evaluate(
    request: EvaluateRequest, provider: RouteProvider, generated_at: datetime
) -> EvaluateResponse:
    if request.road_source:
        provider = SuppliedRoadProvider(
            request.road_source.name,
            request.road_source.description,
            {
                _point(f.location): RouteEstimate(f.road.distance_meters, f.road.duration_seconds)
                for f in request.candidates
                if f.road
            },
        )
    availability = {
        f.facility_id: availability_of(f, request.reference_time, request.status_freshness_minutes)
        for f in request.candidates
    }

    def tie_breakers(candidate: Candidate[FacilityCandidate]) -> tuple[int, int]:
        current = availability[candidate.key]
        return (_FRESHNESS_ORDER[current.state], _STATUS_ORDER[current.status])

    outcome = evaluate_destinations(
        origin=_point(request.origin),
        candidates=[Candidate(f.facility_id, _point(f.location), f) for f in request.candidates],
        constraints=[
            required_capabilities(request.required_capabilities),
            not_refusing,
            receiver_not_refused,
        ],
        provider=provider,
        objective=request.objective,
        tie_breakers=tie_breakers,
    )

    def ranked_entry(rank: int, option: Evaluated[FacilityCandidate]) -> RankedFacility:
        facility = option.candidate.payload
        current = availability[facility.facility_id]
        distance_km = round(option.route.distance_meters / 1000, 2)
        eta_minutes = round(option.route.duration_seconds / 60, 1)
        return RankedFacility(
            facility_id=facility.facility_id,
            name=facility.name,
            rank=rank,
            distance_km=distance_km,
            eta_minutes=eta_minutes,
            availability=current,
            receiving_status=facility.receiving_status,
            selectable=facility.receiving_status == "accepted",
            explanation=[
                "All required capabilities are recorded as available: "
                f"{', '.join(request.required_capabilities)}.",
                f"{'Simulated estimate' if provider.is_simulated else 'By road'}: "
                f"{distance_km} km, {eta_minutes} minutes.",
                _availability_text(current, request.reference_time),
                _RECEIVING_TEXT[facility.receiving_status],
            ],
        )

    count = len(outcome.ranked)
    if count:
        message = (
            f"{count} of {len(request.candidates)} facilities meet all hard requirements. "
            "Acceptance by the receiving facility is still required."
        )
    elif request.candidates:
        message = (
            "No facility meets all hard requirements. Review the exclusion reasons and "
            "escalate through the manual procedure."
        )
    else:
        message = "No candidate facilities were provided. Escalate through the manual procedure."

    return EvaluateResponse(
        request_id=request.request_id,
        engine_version=ENGINE_VERSION,
        generated_at=generated_at,
        status="feasible" if count else "infeasible",
        message=message,
        is_simulated=provider.is_simulated or request.simulation,
        objective=request.objective,
        route_provider=RouteProviderInfo(
            name=provider.info.name,
            type=provider.info.type,
            description=provider.info.description,
        ),
        assumptions=[*provider.assumptions(), *_ASSUMPTIONS],
        ranked=[ranked_entry(i, o) for i, o in enumerate(outcome.ranked, start=1)],
        excluded=[
            ExcludedFacility(
                facility_id=o.candidate.key,
                name=o.candidate.payload.name,
                reasons=[ExclusionReason(code=v.code, message=v.message) for v in o.violations],
            )
            for o in outcome.excluded
        ],
    )
