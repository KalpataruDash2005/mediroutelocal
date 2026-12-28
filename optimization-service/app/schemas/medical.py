"""Request and response contracts of the medical adapter."""

from typing import Annotated, Literal

from pydantic import AwareDatetime, Field, StringConstraints, field_validator, model_validator

from app.models.domain import FreshnessState, Objective
from app.schemas.common import CamelModel, Coordinates, RouteProviderInfo

MAX_CANDIDATES = 500
MAX_REQUIRED_CAPABILITIES = 50
MAX_CAPABILITIES_PER_FACILITY = 200

Identifier = Annotated[str, StringConstraints(min_length=1, max_length=200)]
Code = Annotated[str, StringConstraints(min_length=1, max_length=100)]

CapabilityStatus = Literal["available", "unavailable", "unknown"]
OperationalState = Literal["accepting", "limited", "not_accepting", "unknown"]
ReceivingStatus = Literal[
    "none", "pending", "accepted", "declined", "withdrawn", "expired", "cancelled"
]


class Capability(CamelModel):
    code: Code
    status: CapabilityStatus
    updated_at: AwareDatetime


class OperationalStatus(CamelModel):
    status: OperationalState
    reported_at: AwareDatetime
    source: str = Field(max_length=200)


class RoadFigures(CamelModel):
    distance_meters: int = Field(ge=0)
    duration_seconds: int = Field(ge=0)


class RoadSource(CamelModel):
    name: str = Field(min_length=1, max_length=100)
    description: str = Field(min_length=1, max_length=300)


class FacilityCandidate(CamelModel):
    facility_id: Identifier
    name: str = Field(min_length=1, max_length=300)
    location: Coordinates
    capabilities: list[Capability] = Field(max_length=MAX_CAPABILITIES_PER_FACILITY)
    operational_status: OperationalStatus | None = None
    receiving_status: ReceivingStatus = "none"
    road: RoadFigures | None = None

    @field_validator("capabilities")
    @classmethod
    def unique_codes(cls, value: list[Capability]) -> list[Capability]:
        if len({c.code for c in value}) != len(value):
            raise ValueError("capability codes must be unique per facility")
        return value


class EvaluateRequest(CamelModel):
    request_id: Identifier
    simulation: bool
    reference_time: AwareDatetime
    objective: Objective = "eta"
    origin: Coordinates
    required_capabilities: list[Code] = Field(min_length=1, max_length=MAX_REQUIRED_CAPABILITIES)
    status_freshness_minutes: int = Field(ge=1, le=10080)
    candidates: list[FacilityCandidate] = Field(max_length=MAX_CANDIDATES)
    road_source: RoadSource | None = None

    @model_validator(mode="after")
    def all_or_no_road_figures(self) -> "EvaluateRequest":
        # Road and straight-line figures are never compared with each other.
        measured = sum(c.road is not None for c in self.candidates)
        if measured != (len(self.candidates) if self.road_source else 0):
            raise ValueError("road figures need roadSource and must cover every candidate")
        return self

    @field_validator("required_capabilities")
    @classmethod
    def dedupe_requirements(cls, value: list[str]) -> list[str]:
        return list(dict.fromkeys(value))

    @field_validator("candidates")
    @classmethod
    def unique_facilities(cls, value: list[FacilityCandidate]) -> list[FacilityCandidate]:
        if len({c.facility_id for c in value}) != len(value):
            raise ValueError("facilityId values must be unique")
        return value


class Availability(CamelModel):
    state: FreshnessState
    status: OperationalState
    reported_at: AwareDatetime | None
    source: str | None


class RankedFacility(CamelModel):
    facility_id: str
    name: str
    rank: int
    distance_km: float
    eta_minutes: float
    availability: Availability
    receiving_status: ReceivingStatus
    selectable: bool
    explanation: list[str]


class ExclusionReason(CamelModel):
    code: str
    message: str


class ExcludedFacility(CamelModel):
    facility_id: str
    name: str
    reasons: list[ExclusionReason]


class EvaluateResponse(CamelModel):
    request_id: str
    engine_version: str
    generated_at: AwareDatetime
    status: Literal["feasible", "infeasible"]
    message: str
    is_simulated: bool
    objective: Objective
    route_provider: RouteProviderInfo
    assumptions: list[str]
    ranked: list[RankedFacility]
    excluded: list[ExcludedFacility]


class SimulateRequest(CamelModel):
    seed: int = Field(ge=-(2**63), le=2**63 - 1)
    facility_count: int = Field(ge=1, le=50)


class SimulateResponse(CamelModel):
    is_simulated: bool
    scenario: EvaluateRequest
    result: EvaluateResponse
