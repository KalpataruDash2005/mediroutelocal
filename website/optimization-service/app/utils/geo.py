"""Geodesic helpers."""

from math import asin, cos, radians, sin, sqrt

from app.models.domain import GeoPoint

EARTH_RADIUS_KM = 6371.0088


def great_circle_km(a: GeoPoint, b: GeoPoint) -> float:
    """Haversine distance between two points, in kilometres."""
    lat_a, lat_b = radians(a.latitude), radians(b.latitude)
    half_dlat = (lat_b - lat_a) / 2
    half_dlon = radians(b.longitude - a.longitude) / 2
    h = sin(half_dlat) ** 2 + cos(lat_a) * cos(lat_b) * sin(half_dlon) ** 2
    # min() guards against floating point drift slightly above 1 for antipodes.
    return 2 * EARTH_RADIUS_KM * asin(min(1.0, sqrt(h)))
