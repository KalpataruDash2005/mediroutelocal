"""Routing provider adapter. An authorised provider can replace the demo one."""

from dataclasses import dataclass
from typing import Protocol

from app.models.domain import GeoPoint, RouteEstimate
from app.utils.geo import great_circle_km


@dataclass(frozen=True)
class ProviderInfo:
    name: str
    type: str
    description: str


class RouteProvider(Protocol):
    info: ProviderInfo
    is_simulated: bool

    def estimate(self, origin: GeoPoint, destination: GeoPoint) -> RouteEstimate: ...

    def assumptions(self) -> list[str]: ...


class SuppliedRoadProvider:
    """Road figures the caller already measured, looked up by destination."""

    is_simulated = False

    def __init__(self, name: str, description: str, routes: dict[GeoPoint, RouteEstimate]) -> None:
        self.info = ProviderInfo(name=name, type="road", description=description)
        self._routes = routes

    def estimate(self, origin: GeoPoint, destination: GeoPoint) -> RouteEstimate:
        return self._routes[destination]

    def assumptions(self) -> list[str]:
        return [
            "Distance and ETA follow roads from the routing server named above.",
            "Live traffic and temporary road closures are not considered.",
        ]


class StraightLineProvider:
    """Demo estimate: great-circle distance x road factor at a fixed average speed."""

    is_simulated = True

    def __init__(self, road_factor: float = 1.3, average_speed_kmh: float = 40.0) -> None:
        if road_factor < 1 or average_speed_kmh <= 0:
            raise ValueError("road_factor must be >= 1 and average_speed_kmh > 0")
        self.road_factor = road_factor
        self.average_speed_kmh = average_speed_kmh
        self.info = ProviderInfo(
            name="demo-straight-line",
            type="simulated",
            description=(
                "Simulated estimate from great-circle distance, a road factor and a fixed "
                "average speed. It is not a road route and uses no traffic data."
            ),
        )

    def estimate(self, origin: GeoPoint, destination: GeoPoint) -> RouteEstimate:
        km = great_circle_km(origin, destination) * self.road_factor
        return RouteEstimate(
            distance_meters=round(km * 1000),
            duration_seconds=round(km / self.average_speed_kmh * 3600),
        )

    def assumptions(self) -> list[str]:
        return [
            "Distance and ETA are simulated, not measured road routes.",
            f"Distance is great-circle distance multiplied by a road factor of {self.road_factor}.",
            f"ETA assumes a fixed average speed of {self.average_speed_kmh:g} km/h.",
            "Traffic, road closures and road layout are not considered.",
        ]
