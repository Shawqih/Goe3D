import {
  Cartesian3,
  Cartographic,
  Ellipsoid,
  EllipsoidGeodesic,
  Math as CesiumMath,
  Transforms,
  sampleTerrainMostDetailed,
  type Viewer,
} from 'cesium';
import { sampleRegisteredDemElevation } from './localDemEngine.ts';
import type {
  CutFillResult,
  DrawnCoord,
  ElevationProfilePoint,
  ElevationProfileResult,
  MeasurementResult,
  ProbeResult,
} from './types.ts';

interface SampledWithSource {
  positions: Cartographic[];
  elevationSource: string;
}

/**
 * Samples terrain heights preferring any imported/active on-device DEM grid (bilinear),
 * falling back to CesiumJS terrainProvider / globe.getHeight outside imported bounds.
 */
async function sampleHeightsWithSource(
  viewer: Viewer,
  positions: Cartographic[]
): Promise<SampledWithSource> {
  const results: Cartographic[] = new Array(positions.length);
  const unresolvedIndices: number[] = [];
  const unresolvedCartos: Cartographic[] = [];
  const sources = new Set<string>();

  for (let i = 0; i < positions.length; i++) {
    const c = positions[i];
    const lonDeg = CesiumMath.toDegrees(c.longitude);
    const latDeg = CesiumMath.toDegrees(c.latitude);
    const localHit = sampleRegisteredDemElevation(lonDeg, latDeg);
    if (localHit) {
      results[i] = new Cartographic(c.longitude, c.latitude, localHit.elevation);
      sources.add(localHit.source);
    } else {
      unresolvedIndices.push(i);
      unresolvedCartos.push(c);
    }
  }

  if (unresolvedCartos.length > 0) {
    let fallbackSampled: Cartographic[];
    try {
      fallbackSampled = await sampleTerrainMostDetailed(viewer.terrainProvider, unresolvedCartos);
    } catch {
      fallbackSampled = unresolvedCartos;
    }
    for (let k = 0; k < unresolvedIndices.length; k++) {
      const targetIdx = unresolvedIndices[k];
      const s = fallbackSampled[k];
      if (s && Number.isFinite(s.height)) {
        results[targetIdx] = s;
      } else {
        const orig = unresolvedCartos[k];
        const globeH = viewer.scene.globe.getHeight(orig);
        results[targetIdx] = new Cartographic(
          orig.longitude,
          orig.latitude,
          Number.isFinite(globeH) ? globeH! : 0
        );
      }
    }
    sources.add('Global DEM');
  }

  const elevationSource =
    sources.size === 0 ? 'Global DEM' : Array.from(sources).join(' + ');

  return { positions: results, elevationSource };
}

/**
 * Resolves elevation for a single WGS84 point using active/imported local DEM first,
 * falling back to the active CesiumJS terrain provider.
 */
export async function sampleSingleElevationBound(
  viewer: Viewer | null,
  lonDeg: number,
  latDeg: number
): Promise<{ elevation: number; elevationSource: string }> {
  const localHit = sampleRegisteredDemElevation(lonDeg, latDeg);
  if (localHit) {
    return { elevation: Number(localHit.elevation.toFixed(2)), elevationSource: localHit.source };
  }
  if (!viewer) {
    return { elevation: 0, elevationSource: 'WGS84 Ellipsoid' };
  }
  const { positions, elevationSource } = await sampleHeightsWithSource(viewer, [
    Cartographic.fromDegrees(lonDeg, latDeg),
  ]);
  return {
    elevation: Number((positions[0]?.height || 0).toFixed(2)),
    elevationSource,
  };
}

/**
 * Re-elevates an array of drawn vertices against the currently active imported DEM
 * (or global terrain provider outside bounds).
 */
export async function snapCoordsToDem(
  viewer: Viewer,
  coords: DrawnCoord[]
): Promise<{ coords: DrawnCoord[]; elevationSource: string }> {
  if (coords.length === 0) return { coords, elevationSource: 'Global DEM' };
  const cartos = coords.map((c) => Cartographic.fromDegrees(c.lon, c.lat));
  const { positions, elevationSource } = await sampleHeightsWithSource(viewer, cartos);
  const snapped = coords.map((c, idx) => ({
    lon: c.lon,
    lat: c.lat,
    elev: Number((positions[idx]?.height || 0).toFixed(2)),
  }));
  return { coords: snapped, elevationSource };
}

export async function probeLocationTerrain(viewer: Viewer, cartesian: Cartesian3): Promise<ProbeResult> {
  const centerCarto = Cartographic.fromCartesian(cartesian, Ellipsoid.WGS84);
  const deltaRad = 15 / 6378137.0; // ~15 m baseline for slope/aspect finite difference
  const cosLat = Math.max(0.1, Math.cos(centerCarto.latitude));

  const { positions: samples, elevationSource } = await sampleHeightsWithSource(viewer, [
    new Cartographic(centerCarto.longitude, centerCarto.latitude),
    new Cartographic(centerCarto.longitude + deltaRad / cosLat, centerCarto.latitude), // East
    new Cartographic(centerCarto.longitude - deltaRad / cosLat, centerCarto.latitude), // West
    new Cartographic(centerCarto.longitude, centerCarto.latitude + deltaRad), // North
    new Cartographic(centerCarto.longitude, centerCarto.latitude - deltaRad), // South
  ]);

  const zCenter = samples[0].height;
  const dzDx = (samples[1].height - samples[2].height) / 30.0;
  const dzDy = (samples[3].height - samples[4].height) / 30.0;

  const slopeRad = Math.atan(Math.sqrt(dzDx * dzDx + dzDy * dzDy));
  const slopeDeg = CesiumMath.toDegrees(slopeRad);

  let aspectDeg = 0;
  if (Math.abs(dzDx) > 1e-6 || Math.abs(dzDy) > 1e-6) {
    const downhillAngle = Math.atan2(-dzDx, -dzDy);
    aspectDeg = (CesiumMath.toDegrees(downhillAngle) + 360) % 360;
  }

  return {
    lat: CesiumMath.toDegrees(centerCarto.latitude),
    lon: CesiumMath.toDegrees(centerCarto.longitude),
    elevation: Number(zCenter.toFixed(2)),
    slopeDeg: Number(slopeDeg.toFixed(1)),
    aspectDeg: Number(aspectDeg.toFixed(1)),
    elevationSource,
  };
}

export async function computeDistanceSurvey(
  viewer: Viewer,
  points: Cartesian3[]
): Promise<MeasurementResult> {
  if (points.length < 2) {
    return {
      mode: 'distance',
      pointsCount: points.length,
      distanceMeters: 0,
      surfaceDistanceMeters: 0,
      elevationDeltaMeters: 0,
      gradePercent: 0,
      areaSqMeters: 0,
    };
  }

  const cartos = points.map((p) => Cartographic.fromCartesian(p, Ellipsoid.WGS84));
  const { positions: sampled, elevationSource } = await sampleHeightsWithSource(viewer, cartos);

  let geodesicDist = 0;
  let surfaceDist = 0;
  for (let i = 0; i < sampled.length - 1; i++) {
    const g = new EllipsoidGeodesic(sampled[i], sampled[i + 1], Ellipsoid.WGS84);
    const segHoriz = g.surfaceDistance;
    const dz = sampled[i + 1].height - sampled[i].height;
    geodesicDist += segHoriz;
    surfaceDist += Math.sqrt(segHoriz * segHoriz + dz * dz);
  }

  const elevDelta = sampled[sampled.length - 1].height - sampled[0].height;
  const gradePercent = geodesicDist > 0.1 ? (elevDelta / geodesicDist) * 100 : 0;

  return {
    mode: 'distance',
    pointsCount: points.length,
    distanceMeters: Number(geodesicDist.toFixed(2)),
    surfaceDistanceMeters: Number(surfaceDist.toFixed(2)),
    elevationDeltaMeters: Number(elevDelta.toFixed(2)),
    gradePercent: Number(gradePercent.toFixed(2)),
    areaSqMeters: 0,
    elevationSource,
  };
}

export async function computeAreaSurvey(
  viewer: Viewer,
  points: Cartesian3[]
): Promise<MeasurementResult> {
  if (points.length < 3) {
    const dist = await computeDistanceSurvey(viewer, points);
    return { ...dist, mode: 'area', areaSqMeters: 0 };
  }

  const cartos = points.map((p) => Cartographic.fromCartesian(p, Ellipsoid.WGS84));
  const { positions: sampled, elevationSource } = await sampleHeightsWithSource(viewer, cartos);

  const avgLon = sampled.reduce((s, c) => s + c.longitude, 0) / sampled.length;
  const avgLat = sampled.reduce((s, c) => s + c.latitude, 0) / sampled.length;
  const origin = Cartesian3.fromRadians(avgLon, avgLat, 0, Ellipsoid.WGS84);
  const enuMatrix = Transforms.eastNorthUpToFixedFrame(origin);

  const east = new Cartesian3(enuMatrix[0], enuMatrix[1], enuMatrix[2]);
  const north = new Cartesian3(enuMatrix[4], enuMatrix[5], enuMatrix[6]);

  const localPts: Array<[number, number]> = points.map((p) => {
    const diff = Cartesian3.subtract(p, origin, new Cartesian3());
    return [Cartesian3.dot(diff, east), Cartesian3.dot(diff, north)];
  });

  let area2 = 0;
  for (let i = 0; i < localPts.length; i++) {
    const [x1, y1] = localPts[i];
    const [x2, y2] = localPts[(i + 1) % localPts.length];
    area2 += x1 * y2 - x2 * y1;
  }

  let perimeter = 0;
  for (let i = 0; i < sampled.length; i++) {
    const a = sampled[i];
    const b = sampled[(i + 1) % sampled.length];
    const g = new EllipsoidGeodesic(a, b, Ellipsoid.WGS84);
    perimeter += g.surfaceDistance;
  }

  return {
    mode: 'area',
    pointsCount: points.length,
    distanceMeters: Number(perimeter.toFixed(2)),
    surfaceDistanceMeters: Number(perimeter.toFixed(2)),
    elevationDeltaMeters: 0,
    gradePercent: 0,
    areaSqMeters: Number((Math.abs(area2) * 0.5).toFixed(2)),
    elevationSource,
  };
}

export async function sampleElevationProfile(
  viewer: Viewer,
  points: Cartesian3[],
  totalSamples = 48
): Promise<ElevationProfileResult> {
  if (points.length < 2) {
    return {
      totalDistanceMeters: 0,
      minElevation: 0,
      maxElevation: 0,
      ascentMeters: 0,
      descentMeters: 0,
      samples: [],
    };
  }

  const cartos = points.map((p) => Cartographic.fromCartesian(p, Ellipsoid.WGS84));
  const segLengths: number[] = [];
  let totalDist = 0;

  for (let i = 0; i < cartos.length - 1; i++) {
    const g = new EllipsoidGeodesic(cartos[i], cartos[i + 1], Ellipsoid.WGS84);
    segLengths.push(g.surfaceDistance);
    totalDist += g.surfaceDistance;
  }

  const queryPositions: Cartographic[] = [];
  const distances: number[] = [];

  for (let s = 0; s < totalSamples; s++) {
    const targetDist = totalSamples > 1 ? (s / (totalSamples - 1)) * totalDist : 0;
    let accum = 0;
    let segIdx = 0;
    while (segIdx < segLengths.length - 1 && accum + segLengths[segIdx] < targetDist) {
      accum += segLengths[segIdx];
      segIdx++;
    }
    const segLen = Math.max(0.001, segLengths[segIdx]);
    const frac = Math.max(0, Math.min(1, (targetDist - accum) / segLen));
    const g = new EllipsoidGeodesic(cartos[segIdx], cartos[segIdx + 1], Ellipsoid.WGS84);
    const interp = g.interpolateUsingFraction(frac);
    queryPositions.push(interp);
    distances.push(targetDist);
  }

  const { positions: sampled, elevationSource } = await sampleHeightsWithSource(viewer, queryPositions);

  let minElev = Infinity;
  let maxElev = -Infinity;
  let ascent = 0;
  let descent = 0;
  const profilePoints: ElevationProfilePoint[] = [];

  for (let i = 0; i < sampled.length; i++) {
    const elev = Number(sampled[i].height.toFixed(2));
    if (elev < minElev) minElev = elev;
    if (elev > maxElev) maxElev = elev;
    if (i > 0) {
      const diff = elev - profilePoints[i - 1].elevationMeters;
      if (diff > 0) ascent += diff;
      else descent += Math.abs(diff);
    }
    profilePoints.push({
      distanceMeters: Number(distances[i].toFixed(1)),
      lat: CesiumMath.toDegrees(sampled[i].latitude),
      lon: CesiumMath.toDegrees(sampled[i].longitude),
      elevationMeters: elev,
    });
  }

  return {
    totalDistanceMeters: Number(totalDist.toFixed(1)),
    minElevation: Number((Number.isFinite(minElev) ? minElev : 0).toFixed(2)),
    maxElevation: Number((Number.isFinite(maxElev) ? maxElev : 0).toFixed(2)),
    ascentMeters: Number(ascent.toFixed(1)),
    descentMeters: Number(descent.toFixed(1)),
    samples: profilePoints,
    elevationSource,
  };
}

// ---------- Engineering & COGO Pure Geometry Helpers ----------

const EARTH_RADIUS_M = 6378137.0;

/**
 * Direct geodesic problem (spherical/WGS84-accurate at surveying distances):
 * Computes destination point given start point, azimuth bearing (0=N, 90=E), horizontal distance (m),
 * and optional vertical offset (deltaZ meters OR slope %).
 */
export function computeCogoDestination(
  start: DrawnCoord,
  bearingDeg: number,
  horizontalDistM: number,
  verticalMode: 'deltaZ' | 'slopePct' = 'deltaZ',
  verticalValue = 0
): DrawnCoord {
  const lat1 = (start.lat * Math.PI) / 180;
  const lon1 = (start.lon * Math.PI) / 180;
  const brng = (bearingDeg * Math.PI) / 180;
  const angDist = horizontalDistM / EARTH_RADIUS_M;

  const sinLat1 = Math.sin(lat1);
  const cosLat1 = Math.cos(lat1);
  const sinAd = Math.sin(angDist);
  const cosAd = Math.cos(angDist);

  const lat2 = Math.asin(sinLat1 * cosAd + cosLat1 * sinAd * Math.cos(brng));
  const lon2 =
    lon1 +
    Math.atan2(
      Math.sin(brng) * sinAd * cosLat1,
      cosAd - sinLat1 * Math.sin(lat2)
    );

  const deltaZ =
    verticalMode === 'slopePct'
      ? (horizontalDistM * verticalValue) / 100
      : verticalValue;

  return {
    lon: Number((((lon2 * 180) / Math.PI + 540) % 360 - 180).toFixed(7)),
    lat: Number(((lat2 * 180) / Math.PI).toFixed(7)),
    elev: Number((start.elev + deltaZ).toFixed(2)),
  };
}

/**
 * Generates a geodesic circle / buffer polygon around center with exact radiusMeters.
 */
export function generateGeodesicCircleCoords(
  center: DrawnCoord,
  radiusMeters: number,
  segments = 36
): DrawnCoord[] {
  const r = Math.max(0.5, radiusMeters);
  const pts: DrawnCoord[] = [];
  for (let i = 0; i < segments; i++) {
    const bearing = (i / segments) * 360;
    const p = computeCogoDestination(center, bearing, r, 'deltaZ', 0);
    const localHit = sampleRegisteredDemElevation(p.lon, p.lat);
    pts.push({
      lon: p.lon,
      lat: p.lat,
      elev: localHit ? Number(localHit.elevation.toFixed(2)) : center.elev,
    });
  }
  return pts;
}

/**
 * Generates a 4-corner axis-aligned WGS84 plot rectangle from two opposite corners.
 */
export function generateRectangleCoords(c1: DrawnCoord, c2: DrawnCoord): DrawnCoord[] {
  const minLon = Math.min(c1.lon, c2.lon);
  const maxLon = Math.max(c1.lon, c2.lon);
  const minLat = Math.min(c1.lat, c2.lat);
  const maxLat = Math.max(c1.lat, c2.lat);
  const corners: Array<[number, number]> = [
    [minLon, maxLat],
    [maxLon, maxLat],
    [maxLon, minLat],
    [minLon, minLat],
  ];
  const fallbackElev = Number((((c1.elev + c2.elev) * 0.5)).toFixed(2));
  return corners.map(([lon, lat]) => {
    const localHit = sampleRegisteredDemElevation(lon, lat);
    return {
      lon,
      lat,
      elev: localHit ? Number(localHit.elevation.toFixed(2)) : fallbackElev,
    };
  });
}

function pointInRing(lon: number, lat: number, ring: DrawnCoord[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i].lon;
    const yi = ring[i].lat;
    const xj = ring[j].lon;
    const yj = ring[j].lat;
    const intersect =
      yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-18) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function computePolygonPlanAreaSqM(coords: DrawnCoord[]): number {
  if (coords.length < 3) return 0;
  const meanLat = coords.reduce((s, c) => s + c.lat, 0) / coords.length;
  const meanLon = coords.reduce((s, c) => s + c.lon, 0) / coords.length;
  const mPerDegLat = 111132.954;
  const mPerDegLon = 111132.954 * Math.cos((meanLat * Math.PI) / 180);
  let area2 = 0;
  for (let i = 0; i < coords.length; i++) {
    const a = coords[i];
    const b = coords[(i + 1) % coords.length];
    const x1 = (a.lon - meanLon) * mPerDegLon;
    const y1 = (a.lat - meanLat) * mPerDegLat;
    const x2 = (b.lon - meanLon) * mPerDegLon;
    const y2 = (b.lat - meanLat) * mPerDegLat;
    area2 += x1 * y2 - x2 * y1;
  }
  return Math.abs(area2) * 0.5;
}

/**
 * Pure earthwork Cut & Fill volume calculator from interior terrain elevation samples.
 */
export function computeCutFillFromElevations(
  polygonAreaSqM: number,
  elevations: number[],
  designElevation: number | null,
  elevationSource: string
): CutFillResult {
  if (elevations.length === 0 || polygonAreaSqM <= 0) {
    return {
      polygonAreaSqM: 0,
      designElevation: designElevation ?? 0,
      minElev: 0,
      maxElev: 0,
      meanElev: 0,
      cutVolumeM3: 0,
      fillVolumeM3: 0,
      netVolumeM3: 0,
      sampleCount: 0,
      elevationSource,
    };
  }
  let minE = Infinity;
  let maxE = -Infinity;
  let sum = 0;
  for (const z of elevations) {
    if (z < minE) minE = z;
    if (z > maxE) maxE = z;
    sum += z;
  }
  const meanE = sum / elevations.length;
  const target = designElevation !== null && Number.isFinite(designElevation) ? designElevation : meanE;
  const cellArea = polygonAreaSqM / elevations.length;
  let cutVol = 0;
  let fillVol = 0;
  for (const z of elevations) {
    const diff = z - target;
    if (diff > 0) cutVol += diff * cellArea;
    else fillVol += Math.abs(diff) * cellArea;
  }
  return {
    polygonAreaSqM: Number(polygonAreaSqM.toFixed(2)),
    designElevation: Number(target.toFixed(2)),
    minElev: Number(minE.toFixed(2)),
    maxElev: Number(maxE.toFixed(2)),
    meanElev: Number(meanE.toFixed(2)),
    cutVolumeM3: Number(cutVol.toFixed(1)),
    fillVolumeM3: Number(fillVol.toFixed(1)),
    netVolumeM3: Number((cutVol - fillVol).toFixed(1)),
    sampleCount: elevations.length,
    elevationSource,
  };
}

/**
 * Samples an interior grid over polygonCoords (preferring active imported DEM) and computes
 * Cut & Fill earthwork volumes relative to designElevationM (or mean elevation if null).
 */
export async function computeCutFillVolume(
  viewer: Viewer,
  polygonCoords: DrawnCoord[],
  designElevationM: number | null = null,
  gridResolution = 18
): Promise<CutFillResult> {
  if (polygonCoords.length < 3) {
    return computeCutFillFromElevations(0, [], designElevationM, 'Global DEM');
  }
  const areaSqM = computePolygonPlanAreaSqM(polygonCoords);
  const minLon = Math.min(...polygonCoords.map((c) => c.lon));
  const maxLon = Math.max(...polygonCoords.map((c) => c.lon));
  const minLat = Math.min(...polygonCoords.map((c) => c.lat));
  const maxLat = Math.max(...polygonCoords.map((c) => c.lat));

  const res = Math.max(8, Math.min(28, gridResolution));
  const queryCartos: Cartographic[] = [];
  for (let r = 0; r < res; r++) {
    const lat = minLat + ((r + 0.5) / res) * (maxLat - minLat);
    for (let c = 0; c < res; c++) {
      const lon = minLon + ((c + 0.5) / res) * (maxLon - minLon);
      if (pointInRing(lon, lat, polygonCoords)) {
        queryCartos.push(Cartographic.fromDegrees(lon, lat));
      }
    }
  }

  // Fallback to polygon centroid + vertices if polygon is very thin
  if (queryCartos.length === 0) {
    for (const v of polygonCoords) {
      queryCartos.push(Cartographic.fromDegrees(v.lon, v.lat));
    }
  }

  const { positions, elevationSource } = await sampleHeightsWithSource(viewer, queryCartos);
  const elevations = positions.map((p) => (Number.isFinite(p.height) ? p.height : 0));
  return computeCutFillFromElevations(areaSqM, elevations, designElevationM, elevationSource);
}
