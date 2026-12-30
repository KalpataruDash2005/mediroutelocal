"""CP-SAT selection of one destination under hard constraints.

For a single destination this is equivalent to sorting. It is kept as a solver model
so later multi-stop verticals can add variables and constraints at the same seam.
"""

from collections.abc import Sequence

from ortools.sat.python import cp_model

from app.models.domain import Evaluated


class SolverError(RuntimeError):
    pass


def order_key(option: Evaluated) -> tuple:
    """Total order over options; the unique candidate key makes it deterministic."""
    return (*option.preference, option.candidate.key)


def select_best[T](options: Sequence[Evaluated[T]]) -> Evaluated[T] | None:
    """Return the optimal feasible option, or None when the model is infeasible."""
    if not options:
        return None
    ordered = sorted(options, key=lambda o: o.candidate.key)

    model = cp_model.CpModel()
    chosen = [model.new_bool_var(f"choose_{i}") for i in range(len(ordered))]
    model.add_exactly_one(chosen)
    for variable, option in zip(chosen, ordered, strict=True):
        if not option.feasible:
            model.add(variable == 0)

    # Lexicographic levels: each preference component, then key order as the final tie-break.
    levels = [list(level) for level in zip(*(o.preference for o in ordered), strict=True)]
    levels.append(list(range(len(ordered))))

    solver = cp_model.CpSolver()
    solver.parameters.num_workers = 1
    solver.parameters.random_seed = 0

    for costs in levels:
        objective = cp_model.LinearExpr.weighted_sum(chosen, costs)
        model.minimize(objective)
        status = solver.solve(model)
        if status == cp_model.INFEASIBLE:
            return None
        if status != cp_model.OPTIMAL:
            raise SolverError(f"solver returned {solver.status_name(status)}")
        model.add(objective == round(solver.objective_value))

    return next(o for v, o in zip(chosen, ordered, strict=True) if solver.boolean_value(v))
