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
import type {
  ElevationProfilePoint,
  ElevationProfileResult,
  MeasurementResult,
  ProbeResult,
} from './types.ts';

async function sampleHeightsSafe(viewer: Viewer, positions: Cartographic[]): Promise<Cartographic[]> {
  try {
    const sampled = await sampleTerrainMostDetailed(viewer.terrainProvider, positions);
    return sampled.map((c) => {
      if (Number.isFinite(c.height)) return c;
      const fallback = viewer.scene.globe.getHeight(c);
      return new Cartographic(c.longitude, c.latitude, Number.isFinite(fallback) ? fallback! : 0);
    });
  } catch {
    return positions.map((c) => {
      const fallback = viewer.scene.globe.getHeight(c);
      return new Cartographic(c.longitude, c.latitude, Number.isFinite(fallback) ? fallback! : 0);
    });
  }
}

export async function probeLocationTerrain(viewer: Viewer, cartesian: Cartesian3): Promise<ProbeResult> {
  const centerCarto = Cartographic.fromCartesian(cartesian, Ellipsoid.WGS84);
  const deltaRad = 15 / 6378137.0; // ~15 m baseline for slope/aspect finite difference
  const cosLat = Math.max(0.1, Math.cos(centerCarto.latitude));

  const samples = await sampleHeightsSafe(viewer, [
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
    // Aspect: compass bearing of steepest downhill direction
    const downhillAngle = Math.atan2(-dzDx, -dzDy);
    aspectDeg = (CesiumMath.toDegrees(downhillAngle) + 360) % 360;
  }

  return {
    lat: CesiumMath.toDegrees(centerCarto.latitude),
    lon: CesiumMath.toDegrees(centerCarto.longitude),
    elevation: Number(zCenter.toFixed(2)),
    slopeDeg: Number(slopeDeg.toFixed(1)),
    aspectDeg: Number(aspectDeg.toFixed(1)),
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
  const sampled = await sampleHeightsSafe(viewer, cartos);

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
  const sampled = await sampleHeightsSafe(viewer, cartos);

  // Project vertices onto local tangent plane (ENU) at centroid for accurate surveying area
  const avgLon = sampled.reduce((s, c) => s + c.longitude, 0) / sampled.length;
  const avgLat = sampled.reduce((s, c) => s + c.latitude, 0) / sampled.length;
  const origin = Cartesian3.fromRadians(avgLon, avgLat, 0, Ellipsoid.WGS84);
  const enuMatrix = Transforms.eastNorthUpToFixedFrame(origin);
  const invEnu = new Cartesian3();
  void invEnu;

  // Compute local ENU 2D coordinates via basis vectors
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

  const sampled = await sampleHeightsSafe(viewer, queryPositions);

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
  };
}
