"""Vertical-neutral domain objects shared by the core and the adapters."""

from dataclasses import dataclass
from typing import Literal

Objective = Literal["eta", "distance"]
FreshnessState = Literal["fresh", "stale", "unknown"]


@dataclass(frozen=True)
class GeoPoint:
    latitude: float
    longitude: float


@dataclass(frozen=True)
class RouteEstimate:
    distance_meters: int
    duration_seconds: int


@dataclass(frozen=True)
class Violation:
    """A broken hard constraint. Any violation removes the option."""

    code: str
    message: str


@dataclass(frozen=True)
class Candidate[T]:
    """A possible destination. `payload` is opaque to the core."""

    key: str
    location: GeoPoint
    payload: T


@dataclass(frozen=True)
class Evaluated[T]:
    candidate: Candidate[T]
    route: RouteEstimate
    violations: tuple[Violation, ...]
    preference: tuple[int, ...]

    @property
    def feasible(self) -> bool:
        return not self.violations
