"""Hard constraints. They filter options and are never weighed against a score."""

from collections.abc import Callable, Iterable, Sequence

from app.models.domain import Candidate, Violation

type HardConstraint[T] = Callable[[Candidate[T]], Iterable[Violation]]


def check_constraints[T](
    candidate: Candidate[T], constraints: Sequence[HardConstraint[T]]
) -> tuple[Violation, ...]:
    """Run every constraint so that all reasons for exclusion are reported."""
    return tuple(violation for constraint in constraints for violation in constraint(candidate))
