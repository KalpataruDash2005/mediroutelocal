# ADR-001: Valhalla as the routing engine

**Status:** Accepted (live-traffic loading to be proven by a trial)
**Date:** 2026-12-29
**Feature:** dynamic-rerouting

## Context
Routes must respect each vehicle's size and react to our own traffic data, using only free self-hosted software.

## Decision
Replace OSRM with Valhalla.

## Alternatives Considered
| Alternative | Why not |
|---|---|
| Keep OSRM | Vehicle rules are fixed when the map is prepared, so arbitrary sizes cannot be sent per request. |
| GraphHopper | Flexible, but some traffic features may need extra work or a paid plan; user requires free. |
| Paid traffic APIs | Cost, and terms may forbid passing data on through our API. |

## Consequences
- Positive: size-aware routing per request.
- Negative: map must be rebuilt for Valhalla; existing OSRM code and container are replaced.
- Risk: live-traffic tooling is thinly documented. Mitigation: trial before building on it; fall back to
  applying our own edge penalties or excluded locations per request.

## Trial result 2026-12-29 (specs/valhalla-traffic-trial.py, Valhalla 3.9.3, Gujarat extract)
- Writing speeds into traffic.tar changed a 5.16 km / 377 s route to 4.56 km / 415 s without a restart; clearing restored it.
- Truck 4.5 m / 20 t got a different route from a car on 2 of 5 pairs.
- Requires date_time {type: 0} and the timezone db. A build without it (and without default speeds) returned no routes until force rebuilt.
