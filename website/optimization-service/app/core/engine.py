"""Destination evaluation pipeline: route estimate, hard constraints, scoring, selection."""

from collections.abc import Callable, Sequence
from dataclasses import dataclass

from app.algorithms.scoring import preference_vector
from app.algorithms.selection import order_key, select_best
from app.core.constraints import HardConstraint, check_constraints
from app.core.routing import RouteProvider
from app.models.domain import Candidate, Evaluated, GeoPoint, Objective

ENGINE_VERSION = "1.0.0"


@dataclass(frozen=True)
class Outcome[T]:
    ranked: list[Evaluated[T]]
    excluded: list[Evaluated[T]]


def evaluate_destinations[T](
    origin: GeoPoint,
    candidates: Sequence[Candidate[T]],
    constraints: Sequence[HardConstraint[T]],
    provider: RouteProvider,
    objective: Objective,
    tie_breakers: Callable[[Candidate[T]], tuple[int, ...]] = lambda _: (),
) -> Outcome[T]:
    """Candidate keys must be unique."""
    evaluated = []
    for candidate in candidates:
        route = provider.estimate(origin, candidate.location)
        evaluated.append(
            Evaluated(
                candidate=candidate,
                route=route,
                violations=check_constraints(candidate, constraints),
                preference=preference_vector(route, objective, tie_breakers(candidate)),
            )
        )

    best = select_best(evaluated)
    ranked: list[Evaluated[T]] = []
    if best is not None:
        rest = (o for o in evaluated if o.feasible and o is not best)
        ranked = [best, *sorted(rest, key=order_key)]
    excluded = sorted((o for o in evaluated if not o.feasible), key=lambda o: o.candidate.key)
    return Outcome(ranked=ranked, excluded=excluded)
