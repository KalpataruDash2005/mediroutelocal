# Builds the self-hosted Gujarat road-routing data in ./routing-data. Run once, and again to update the map.
# Downloads about 226 MB of OpenStreetMap data (Geofabrik, western India) and two small Docker images.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$data = Join-Path $root 'routing-data'
$osrm = 'ghcr.io/project-osrm/osrm-backend:v5.27.1'
$source = 'https://download.geofabrik.de/asia/india/western-zone-latest.osm.pbf'
$zone = Join-Path $data 'western-zone.osm.pbf'
$gujaratBox = '68.1,20.05,74.5,24.75'   # west,south,east,north

function Invoke-Docker {
    & docker @args
    if ($LASTEXITCODE -ne 0) { throw "docker $($args -join ' ') failed" }
}

New-Item -ItemType Directory -Force $data | Out-Null
if (-not (Test-Path $zone)) {
    Write-Host 'Downloading western India map data...'
    & curl.exe --fail --location --output "$zone.part" $source
    if ($LASTEXITCODE -ne 0) { throw 'Download failed' }
    $expected = ((& curl.exe --fail --silent --location "$source.md5") -split '\s+')[0]
    $actual = (Get-FileHash "$zone.part" -Algorithm MD5).Hash
    if ($actual -ne $expected) { throw 'The downloaded file does not match its published checksum' }
    Move-Item "$zone.part" $zone
}

Write-Host 'Cutting out Gujarat...'
Invoke-Docker build -q -t mediroute-osmium -f (Join-Path $PSScriptRoot 'osmium.Dockerfile') $PSScriptRoot
Invoke-Docker run --rm -v "${data}:/data" mediroute-osmium extract --bbox $gujaratBox --overwrite -o /data/gujarat.osm.pbf /data/western-zone.osm.pbf

Write-Host 'Building the road network (a few minutes)...'
Invoke-Docker run --rm -v "${data}:/data" $osrm osrm-extract -p /opt/car.lua /data/gujarat.osm.pbf
Invoke-Docker run --rm -v "${data}:/data" $osrm osrm-partition /data/gujarat.osrm
Invoke-Docker run --rm -v "${data}:/data" $osrm osrm-customize /data/gujarat.osrm
Write-Host 'Done. Start it with: docker compose --profile app up -d'
