# Builds the Gujarat road data and hospital list in ./routing-data. Run once, and again to update the map.
# Downloads about 226 MB of OpenStreetMap data (Geofabrik, western India) and small Docker images.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$data = Join-Path $root 'routing-data'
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

$valhalla = Join-Path $data 'valhalla'
New-Item -ItemType Directory -Force $valhalla | Out-Null
# Valhalla builds its road tiles from this extract when it first starts.
Copy-Item (Join-Path $data 'gujarat.osm.pbf') $valhalla

Write-Host 'Listing hospitals...'
Invoke-Docker run --rm -v "${data}:/data" mediroute-osmium tags-filter /data/gujarat.osm.pbf nwr/amenity=hospital --overwrite -o /data/hospitals.osm.pbf
Invoke-Docker run --rm -v "${data}:/data" mediroute-osmium export /data/hospitals.osm.pbf -f geojsonseq --overwrite -o /data/valhalla/hospitals.geojsonseq

Write-Host 'Done. Start it with: docker compose --profile app up -d'
