"""Medical hard constraints expressed against the core constraint interface."""

from collections.abc import Iterator, Sequence

from app.core.constraints import HardConstraint
from app.models.domain import Candidate, Violation
from app.schemas.medical import FacilityCandidate

type FacilityConstraint = HardConstraint[FacilityCandidate]


def required_capabilities(codes: Sequence[str]) -> FacilityConstraint:
    """Only an `available` capability satisfies a requirement."""

    def check(candidate: Candidate[FacilityCandidate]) -> Iterator[Violation]:
        statuses = {c.code: c.status for c in candidate.payload.capabilities}
        for code in codes:
            status = statuses.get(code)
            if status is None:
                yield Violation(
                    "MISSING_CAPABILITY", f"Required capability '{code}' is not recorded."
                )
            elif status == "unavailable":
                yield Violation(
                    "CAPABILITY_UNAVAILABLE", f"Required capability '{code}' is unavailable."
                )
            elif status != "available":
                yield Violation(
                    "CAPABILITY_UNKNOWN",
                    f"Required capability '{code}' has unknown availability.",
                )

    return check


def not_refusing(candidate: Candidate[FacilityCandidate]) -> Iterator[Violation]:
    """A latest report of not_accepting blocks selection however old it is."""
    report = candidate.payload.operational_status
    if report is not None and report.status == "not_accepting":
        yield Violation("NOT_ACCEPTING", "The latest operational report is 'not accepting'.")


def receiver_not_refused(candidate: Candidate[FacilityCandidate]) -> Iterator[Violation]:
    status = candidate.payload.receiving_status
    if status == "declined":
        yield Violation("DECLINED", "The facility declined the receiving request.")
    elif status == "withdrawn":
        yield Violation("WITHDRAWN", "The facility withdrew its acceptance.")
