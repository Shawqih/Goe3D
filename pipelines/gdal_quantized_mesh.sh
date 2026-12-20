#!/usr/bin/env bash
# GeoSurvey Production GDAL + PROJ + Cesium Quantized-Mesh Pipeline
# Usage: ./pipelines/gdal_quantized_mesh.sh <input_copernicus_dem.tif> <output_terrain_dir> [max_zoom]
set -euo pipefail

INPUT_DEM="${1:?Usage: $0 <input_copernicus_dem.tif> <output_terrain_dir> [max_zoom]}"
OUTPUT_DIR="${2:?Usage: $0 <input_copernicus_dem.tif> <output_terrain_dir> [max_zoom]}"
MAX_ZOOM="${3:-13}"

mkdir -p "$OUTPUT_DIR"
WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT

echo "[1/3] Inspecting DEM metadata and CRS with GDAL/PROJ..."
gdalinfo "$INPUT_DEM" | head -n 30

echo "[2/3] Reprojecting DEM to WGS84 (EPSG:4326) bilinear float32 GeoTIFF..."
gdalwarp \
  -t_srs EPSG:4326 \
  -r bilinear \
  -ot Float32 \
  -dstnodata -32768 \
  -co TILED=YES \
  -co COMPRESS=DEFLATE \
  "$INPUT_DEM" \
  "$WORK_DIR/dem_wgs84.tif"

echo "[3/3] Generating Cesium Quantized-Mesh 1.0 tiles (z=0..$MAX_ZOOM)..."
if command -v ctb-tile >/dev/null 2>&1; then
  ctb-tile -f Mesh -C -N -e "$MAX_ZOOM" -o "$OUTPUT_DIR" "$WORK_DIR/dem_wgs84.tif"
  ctb-tile -f Mesh -C -N -l -e "$MAX_ZOOM" -o "$OUTPUT_DIR" "$WORK_DIR/dem_wgs84.tif"
else
  echo "ctb-tile not found; delegating to GeoSurvey Node Quantized-Mesh compiler..."
  npx tsx -e "
    import fs from 'node:fs';
    import { compileDemToQuantizedMesh } from './server/terrainPipeline.ts';
    const buf = fs.readFileSync('$WORK_DIR/dem_wgs84.tif');
    await compileDemToQuantizedMesh({
      datasetId: 'cli-output',
      name: 'GDAL Pipeline DEM',
      sourceLabel: '$INPUT_DEM',
      attribution: 'Copernicus DEM',
      license: 'Copernicus DEM License',
      outputRootDir: '$OUTPUT_DIR',
      maxZoom: Number('$MAX_ZOOM'),
      rawTiffBuffer: buf,
    });
  "
fi

echo "Quantized-mesh terrain generated at: $OUTPUT_DIR"
