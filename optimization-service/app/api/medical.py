"""HTTP handlers. Sync so that solving runs in the thread pool, off the event loop."""

from datetime import UTC, datetime

from fastapi import APIRouter

from app.core.routing import StraightLineProvider
from app.schemas.medical import (
    EvaluateRequest,
    EvaluateResponse,
    SimulateRequest,
    SimulateResponse,
)
from app.services.medical.evaluate import evaluate
from app.services.medical.simulate import build_scenario

router = APIRouter(prefix="/v1")
provider = StraightLineProvider()


@router.post("/medical/evaluate", response_model=EvaluateResponse)
def evaluate_medical(request: EvaluateRequest) -> EvaluateResponse:
    return evaluate(request, provider, generated_at=datetime.now(UTC))


@router.post("/simulate", response_model=SimulateResponse)
def simulate(request: SimulateRequest) -> SimulateResponse:
    scenario = build_scenario(request.seed, request.facility_count)
    # generated_at is the scenario time, keeping the whole response reproducible.
    result = evaluate(scenario, provider, generated_at=scenario.reference_time)
    return SimulateResponse(is_simulated=True, scenario=scenario, result=result)
