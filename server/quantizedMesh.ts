import zlib from 'node:zlib';

// WGS84 Ellipsoid parameters (meters)
const WGS84_A = 6378137.0;
const WGS84_F = 1.0 / 298.257223563;
const WGS84_B = WGS84_A * (1.0 - WGS84_F);
const WGS84_E2 = 2 * WGS84_F - WGS84_F * WGS84_F;

const DEG_TO_RAD = Math.PI / 180.0;

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface TileBounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

/**
 * Convert geodetic WGS84 coordinates (degrees, meters) to ECEF Cartesian (meters).
 */
export function geodeticToEcef(lonDeg: number, latDeg: number, heightMeters: number): Vec3 {
  const lon = lonDeg * DEG_TO_RAD;
  const lat = latDeg * DEG_TO_RAD;
  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);
  const N = WGS84_A / Math.sqrt(1.0 - WGS84_E2 * sinLat * sinLat);
  return {
    x: (N + heightMeters) * cosLat * Math.cos(lon),
    y: (N + heightMeters) * cosLat * Math.sin(lon),
    z: (N * (1.0 - WGS84_E2) + heightMeters) * sinLat,
  };
}

function zigZagEncode(n: number): number {
  return (n << 1) ^ (n >> 31);
}

/**
 * Compute Cesium horizon occlusion point in scaled ellipsoid coordinates.
 * Based on Cesium's EllipsoidalOccluder horizon point calculation.
 */
function computeHorizonOcclusionPoint(center: Vec3, points: Vec3[]): Vec3 {
  const invRadii = { x: 1 / WGS84_A, y: 1 / WGS84_A, z: 1 / WGS84_B };
  const scalePoint = (p: Vec3): Vec3 => ({
    x: p.x * invRadii.x,
    y: p.y * invRadii.y,
    z: p.z * invRadii.z,
  });

  const scaledCenter = scalePoint(center);
  const magSq = scaledCenter.x ** 2 + scaledCenter.y ** 2 + scaledCenter.z ** 2;
  const mag = Math.sqrt(magSq) || 1;
  const direction = {
    x: scaledCenter.x / mag,
    y: scaledCenter.y / mag,
    z: scaledCenter.z / mag,
  };

  let maxMagnitude = 1.0;
  for (const pt of points) {
    const sp = scalePoint(pt);
    const spMagSq = sp.x * sp.x + sp.y * sp.y + sp.z * sp.z;
    const dot = sp.x * direction.x + sp.y * direction.y + sp.z * direction.z;
    if (dot <= 0) {
      continue;
    }
    const cosAlpha = dot / Math.sqrt(spMagSq);
    const sinAlpha = Math.sqrt(Math.max(0, 1 - cosAlpha * cosAlpha));
    const magnitude =
      spMagSq > 1.0
        ? (dot + Math.sqrt(Math.max(0, spMagSq - 1.0)) * sinAlpha) / 1.0
        : 1.0;
    if (magnitude > maxMagnitude) {
      maxMagnitude = magnitude;
    }
  }

  return {
    x: direction.x * maxMagnitude * WGS84_A,
    y: direction.y * maxMagnitude * WGS84_A,
    z: direction.z * maxMagnitude * WGS84_B,
  };
}

/**
 * Encode a regular grid of terrain elevations (gridSize x gridSize, row-major South->North, West->East)
 * into a gzip-compressed Cesium Quantized-Mesh 1.0 binary tile.
 */
export function encodeQuantizedMeshTile(
  bounds: TileBounds,
  gridSize: number,
  heights: Float32Array
): Buffer {
  const vertexCountRaw = gridSize * gridSize;
  const rawU = new Uint16Array(vertexCountRaw);
  const rawV = new Uint16Array(vertexCountRaw);
  const rawH = new Uint16Array(vertexCountRaw);
  const ecefPoints: Vec3[] = new Array(vertexCountRaw);

  let minHeight = Infinity;
  let maxHeight = -Infinity;
  for (let i = 0; i < heights.length; i++) {
    const h = Number.isFinite(heights[i]) ? heights[i] : 0;
    if (h < minHeight) minHeight = h;
    if (h > maxHeight) maxHeight = h;
  }
  if (!Number.isFinite(minHeight) || !Number.isFinite(maxHeight)) {
    minHeight = 0;
    maxHeight = 0;
  }
  const heightRange = maxHeight - minHeight;

  const lonSpan = bounds.east - bounds.west;
  const latSpan = bounds.north - bounds.south;

  for (let row = 0; row < gridSize; row++) {
    const vNorm = row / (gridSize - 1);
    const lat = bounds.south + vNorm * latSpan;
    const vQuant = Math.round(vNorm * 32767);

    for (let col = 0; col < gridSize; col++) {
      const idx = row * gridSize + col;
      const uNorm = col / (gridSize - 1);
      const lon = bounds.west + uNorm * lonSpan;
      const uQuant = Math.round(uNorm * 32767);

      const h = Number.isFinite(heights[idx]) ? heights[idx] : minHeight;
      const hNorm = heightRange > 1e-5 ? (h - minHeight) / heightRange : 0;
      const hQuant = Math.max(0, Math.min(32767, Math.round(hNorm * 32767)));

      rawU[idx] = uQuant;
      rawV[idx] = vQuant;
      rawH[idx] = hQuant;
      ecefPoints[idx] = geodeticToEcef(lon, lat, h);
    }
  }

  // Build CCW triangle indices (viewed from outside the ellipsoid, i.e., +Z in u-v plane)
  const rawTriangles: number[] = [];
  for (let row = 0; row < gridSize - 1; row++) {
    for (let col = 0; col < gridSize - 1; col++) {
      const bl = row * gridSize + col;
      const br = bl + 1;
      const tl = (row + 1) * gridSize + col;
      const tr = tl + 1;

      // Triangle 1: bl -> br -> tr (CCW in u,v)
      rawTriangles.push(bl, br, tr);
      // Triangle 2: bl -> tr -> tl (CCW in u,v)
      rawTriangles.push(bl, tr, tl);
    }
  }

  // Re-index vertices in order of first appearance for High-Water Mark compression
  const remap = new Int32Array(vertexCountRaw).fill(-1);
  const orderedIndices: number[] = [];
  let nextId = 0;
  const remappedTriangles = new Uint16Array(rawTriangles.length);

  for (let i = 0; i < rawTriangles.length; i++) {
    const orig = rawTriangles[i];
    let mapped = remap[orig];
    if (mapped === -1) {
      mapped = nextId++;
      remap[orig] = mapped;
      orderedIndices.push(orig);
    }
    remappedTriangles[i] = mapped;
  }

  const vertexCount = orderedIndices.length;
  const uOrdered = new Uint16Array(vertexCount);
  const vOrdered = new Uint16Array(vertexCount);
  const hOrdered = new Uint16Array(vertexCount);

  for (let i = 0; i < vertexCount; i++) {
    const orig = orderedIndices[i];
    uOrdered[i] = rawU[orig];
    vOrdered[i] = rawV[orig];
    hOrdered[i] = rawH[orig];
  }

  // Edge indices (using remapped vertex indices)
  const westIndices: number[] = [];
  const southIndices: number[] = [];
  const eastIndices: number[] = [];
  const northIndices: number[] = [];

  for (let row = 0; row < gridSize; row++) {
    westIndices.push(remap[row * gridSize]);
    eastIndices.push(remap[row * gridSize + (gridSize - 1)]);
  }
  for (let col = 0; col < gridSize; col++) {
    southIndices.push(remap[col]);
    northIndices.push(remap[(gridSize - 1) * gridSize + col]);
  }

  // Bounding volume & center
  const centerLon = (bounds.west + bounds.east) * 0.5;
  const centerLat = (bounds.south + bounds.north) * 0.5;
  const centerHeight = (minHeight + maxHeight) * 0.5;
  const center = geodeticToEcef(centerLon, centerLat, centerHeight);

  let maxRadiusSq = 0;
  for (const pt of ecefPoints) {
    const dx = pt.x - center.x;
    const dy = pt.y - center.y;
    const dz = pt.z - center.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 > maxRadiusSq) maxRadiusSq = d2;
  }
  const boundingRadius = Math.sqrt(maxRadiusSq);
  const horizonPoint = computeHorizonOcclusionPoint(center, ecefPoints);

  // Calculate exact binary byte size
  const headerBytes = 88;
  const vertexDataBytes = 4 + vertexCount * 3 * 2;
  const triangleCount = remappedTriangles.length / 3;
  const indexDataBytes = 4 + remappedTriangles.length * 2;
  const edgeBytes =
    4 +
    westIndices.length * 2 +
    4 +
    southIndices.length * 2 +
    4 +
    eastIndices.length * 2 +
    4 +
    northIndices.length * 2;

  const buffer = Buffer.allocUnsafe(headerBytes + vertexDataBytes + indexDataBytes + edgeBytes);
  let offset = 0;

  // 1. Header (88 bytes)
  buffer.writeDoubleLE(center.x, offset); offset += 8;
  buffer.writeDoubleLE(center.y, offset); offset += 8;
  buffer.writeDoubleLE(center.z, offset); offset += 8;
  buffer.writeFloatLE(minHeight, offset); offset += 4;
  buffer.writeFloatLE(maxHeight, offset); offset += 4;
  buffer.writeDoubleLE(center.x, offset); offset += 8;
  buffer.writeDoubleLE(center.y, offset); offset += 8;
  buffer.writeDoubleLE(center.z, offset); offset += 8;
  buffer.writeDoubleLE(boundingRadius, offset); offset += 8;
  buffer.writeDoubleLE(horizonPoint.x, offset); offset += 8;
  buffer.writeDoubleLE(horizonPoint.y, offset); offset += 8;
  buffer.writeDoubleLE(horizonPoint.z, offset); offset += 8;

  // 2. VertexData (zig-zag delta encoded)
  buffer.writeUInt32LE(vertexCount, offset); offset += 4;

  let prevU = 0;
  for (let i = 0; i < vertexCount; i++) {
    buffer.writeUInt16LE(zigZagEncode(uOrdered[i] - prevU), offset);
    offset += 2;
    prevU = uOrdered[i];
  }

  let prevV = 0;
  for (let i = 0; i < vertexCount; i++) {
    buffer.writeUInt16LE(zigZagEncode(vOrdered[i] - prevV), offset);
    offset += 2;
    prevV = vOrdered[i];
  }

  let prevH = 0;
  for (let i = 0; i < vertexCount; i++) {
    buffer.writeUInt16LE(zigZagEncode(hOrdered[i] - prevH), offset);
    offset += 2;
    prevH = hOrdered[i];
  }

  // 3. IndexData16 (High-Water Mark encoded)
  buffer.writeUInt32LE(triangleCount, offset); offset += 4;
  let highest = 0;
  for (let i = 0; i < remappedTriangles.length; i++) {
    const idx = remappedTriangles[i];
    const code = highest - idx;
    buffer.writeUInt16LE(code, offset);
    offset += 2;
    if (code === 0) {
      highest++;
    }
  }

  // 4. EdgeIndices16
  const writeEdge = (arr: number[]) => {
    buffer.writeUInt32LE(arr.length, offset);
    offset += 4;
    for (let i = 0; i < arr.length; i++) {
      buffer.writeUInt16LE(arr[i], offset);
      offset += 2;
    }
  };
  writeEdge(westIndices);
  writeEdge(southIndices);
  writeEdge(eastIndices);
  writeEdge(northIndices);

  return zlib.gzipSync(buffer);
}
