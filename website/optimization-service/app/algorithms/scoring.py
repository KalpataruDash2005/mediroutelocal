"""Lexicographic scoring: the objective first, then tie-breakers. Lower is better."""

from app.models.domain import Objective, RouteEstimate


def preference_vector(
    route: RouteEstimate, objective: Objective, tie_breakers: tuple[int, ...] = ()
) -> tuple[int, ...]:
    metrics = (route.duration_seconds, route.distance_meters)
    if objective == "distance":
        metrics = metrics[::-1]
    return (*metrics, *tie_breakers)
