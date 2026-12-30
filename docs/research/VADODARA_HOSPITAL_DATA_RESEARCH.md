# Vadodara Hospital Data Research — Initial Findings

**Research date:** 29 December 2026  
**Scope:** Vadodara district, Gujarat  
**Purpose:** discover facilities for a future verified MediRoute directory. This is not a clinical recommendation or an operational hospital list.

## What the sources can and cannot provide

| Source | Useful for | Does not establish |
|---|---|---|
| Vadodara District Administration hospital directory | Officially published starting list and addresses | Complete district coverage, current emergency services, ICU/bed availability, acceptance |
| ABDM Health Facility Registry (HFR) | Registered facility identity and registry metadata; facility search/API subject to access | Real-time bed/ICU/ventilator availability or incident-specific acceptance |
| OpenStreetMap + Overpass | Candidate hospital names, mapped coordinates and OSM object IDs | Accuracy/completeness, medical capabilities, current opening/emergency status or available beds |
| Hospital website / phone / signed confirmation | Facility-specific claims and participation when confirmed by the hospital | Live capacity unless the hospital explicitly provides a current feed or operator updates it |
| Hospital operator portal | Timestamped capability/status updates and incident acceptance from authorized staff | Independent verification that the hospital's update is clinically accurate; partner governance still required |

## Official district directory

The Vadodara District Administration page lists Bankers Heart Institute, Jamnabai General Hospital (Government), Manubhai Patel Dental College, SSG Hospital (Government), Sterling Hospital Vadodara, Tricolour Hospitals and VINS Hospital. Page displayed last updated 23 December 2026 at research time.

Source: https://vadodara.nic.in/public-utility-category/hospitals/

This is a useful official seed list, but it is clearly not a complete all-district operational dataset. A dental college should not automatically be treated as an emergency receiving hospital.

## ABDM HFR

- Official portal: https://facility.abdm.gov.in/
- HFR API docs: https://sandbox.abdm.gov.in/docs/hfr
- HFR is a registry of healthcare facilities and uses a unique facility identifier.
- Sandbox API integration requires an application and approval; credentials are not assumed to be public/anonymous.
- HFR listing does not mean a facility shares live beds or agrees to receive a particular patient.

## OpenStreetMap discovery query

Use Overpass Turbo: https://overpass-turbo.eu/

Paste and run:

```overpass
[out:json][timeout:60];
{{geocodeArea:Vadodara District, Gujarat}}->.searchArea;
(
  nwr["amenity"="hospital"](area.searchArea);
  nwr["healthcare"="hospital"](area.searchArea);
);
out center tags;
```

Export the result as GeoJSON/CSV and retain OSM element type, OSM ID, tags, coordinates/center, query date and attribution. Inspect duplicates and boundary geocoding. OSM is community-maintained and all imported candidates remain unverified until checked.

## Initial candidate batch

See `../../data/import-staging/vadodara-hospital-candidates.csv`.

The batch combines entries from the official district list with additional Vadodara-area discovery results. It is intentionally a *candidate register*, not a verified facility dataset. Some records are city-centre entries and some are in Waghodia/Vadodara district; district boundary membership must be confirmed during the Overpass/HFR reconciliation step.

## Verification checklist for each facility

1. Confirm exact legal/operating facility name and branch.
2. Confirm full address, district/taluka and correct ambulance entrance coordinates.
3. Record HFR Facility ID if the facility is listed and the identifier is confirmed.
4. Confirm emergency intake hours and emergency contact directly with the facility.
5. Confirm capabilities individually (e.g. ICU, trauma, cardiac, NICU) with named facility representative and date; do not infer from specialty marketing.
6. Identify authorized hospital resource operator and contact path.
7. Confirm whether the facility is willing to receive incident-specific requests and what acceptance process it will use.
8. Record data-sharing permission, update frequency, expiry/freshness and escalation contact.
9. Keep live beds/resources as `unknown` until the hospital reports them through an authorized process.

## Outreach script (manual)

We are developing a local emergency-routing prototype for Vadodara. We are not requesting patient records. We would like to verify your facility's emergency contact, services and ambulance entrance, and explore whether an authorized staff member can test a dashboard to receive/accept/decline pre-arrival requests. We will not display bed or resource availability unless your facility explicitly provides and timestamps it. Could you direct us to the hospital administrator or emergency department operations contact?

## OSM service cautions

- Respect Overpass instance usage limits and avoid repeated large queries.
- OSM public tile servers are not a free unlimited production map CDN. Keep development traffic low, show attribution, and use local/self-hosted data for sustained workloads.
- Do not send patient names, phone numbers or confidential data to OSM services.

## First implementation phase status

The source repository now includes a separate discovery staging migration and a dry-run-first CSV importer. The staging table is intentionally separate from operational `facilities`; it does not make unverified hospitals eligible for routing. Import execution is pending the developer's local database setup and review.

Commands (from `backend/`):

```powershell
npm ci
npm run migrate
npm run import:facility-candidates
# Review the dry-run output and CSV first.
npm run import:facility-candidates -- --apply
```
