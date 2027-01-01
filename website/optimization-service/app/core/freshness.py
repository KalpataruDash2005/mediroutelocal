"""Age classification of externally reported data."""

from datetime import datetime, timedelta

from app.models.domain import FreshnessState

# Tolerated clock difference for timestamps slightly ahead of the reference time.
MAX_FUTURE_SKEW = timedelta(minutes=2)


def is_future_dated(reported_at: datetime, reference_time: datetime) -> bool:
    return reported_at - reference_time > MAX_FUTURE_SKEW


def freshness_state(
    reported_at: datetime | None, reference_time: datetime, max_age_minutes: int
) -> FreshnessState:
    """A report exactly at the age limit is fresh. Unverifiable timestamps are unknown."""
    if reported_at is None or is_future_dated(reported_at, reference_time):
        return "unknown"
    age = reference_time - reported_at
    return "fresh" if age <= timedelta(minutes=max_age_minutes) else "stale"
