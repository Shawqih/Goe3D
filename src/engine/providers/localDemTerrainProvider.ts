import {
  Credit,
  Ellipsoid,
  Event,
  GeographicTilingScheme,
  HeightmapTerrainData,
  Math as CesiumMath,
  TerrainData,
  TerrainProvider,
  type Request,
  type TileAvailability,
} from 'cesium';
import { getLocalDem, sampleDemGridBilinear, type LocalDemGrid } from '../localDemEngine.ts';

/**
 * Fully offline CesiumJS TerrainProvider powered by an on-device Float32 elevation grid
 * (GeoTIFF, Esri ASCII .dem/.asc/.grd, SRTM .hgt, or cached Copernicus GLO-30).
 * Zero server, zero Cesium ion, zero API keys required.
 */
export class LocalDemTerrainProvider implements TerrainProvider {
  readonly errorEvent = new Event<TerrainProvider.ErrorEvent>();
  readonly credit: Credit;
  readonly tilingScheme: GeographicTilingScheme;
  readonly hasWaterMask = false;
  readonly hasVertexNormals = false;
  readonly availability: TileAvailability | undefined = undefined;

  private readonly tileWidth = 33;
  private readonly maxLevel = 14;
  private readonly demId: string;
  private grid: LocalDemGrid | null;
  private readonly levelZeroGeometricError: number;

  constructor(options: { demId: string; grid?: LocalDemGrid | null; creditText?: string }) {
    this.demId = options.demId;
    this.grid = options.grid || null;
    this.credit = new Credit(
      options.creditText || options.grid?.attribution || 'GeoSurvey On-Device DEM Mesh',
      true
    );
    this.tilingScheme = new GeographicTilingScheme({ ellipsoid: Ellipsoid.WGS84 });
    this.levelZeroGeometricError = TerrainProvider.getEstimatedLevelZeroGeometricErrorForAHeightmap(
      this.tilingScheme.ellipsoid,
      this.tileWidth,
      this.tilingScheme.getNumberOfXTilesAtLevel(0)
    );
  }

  getLevelMaximumGeometricError(level: number): number {
    return this.levelZeroGeometricError / (1 << level);
  }

  getTileDataAvailable(x: number, y: number, level: number): boolean {
    if (level < 0 || level > this.maxLevel) return false;
    const xTiles = this.tilingScheme.getNumberOfXTilesAtLevel(level);
    const yTiles = this.tilingScheme.getNumberOfYTilesAtLevel(level);
    return x >= 0 && x < xTiles && y >= 0 && y < yTiles;
  }

  loadTileDataAvailability(): undefined {
    return undefined;
  }

  requestTileGeometry(
    x: number,
    y: number,
    level: number,
    _request?: Request
  ): Promise<TerrainData> | undefined {
    if (!this.getTileDataAvailable(x, y, level)) {
      return undefined;
    }

    return this.buildHeightmapTile(x, y, level);
  }

  private async buildHeightmapTile(x: number, y: number, level: number): Promise<TerrainData> {
    if (!this.grid) {
      this.grid = await getLocalDem(this.demId);
    }

    const rect = this.tilingScheme.tileXYToRectangle(x, y, level);
    const west = CesiumMath.toDegrees(rect.west);
    const south = CesiumMath.toDegrees(rect.south);
    const east = CesiumMath.toDegrees(rect.east);
    const north = CesiumMath.toDegrees(rect.north);

    const w = this.tileWidth;
    const heights = new Float32Array(w * w);

    const grid = this.grid;
    const overlapsDem =
      grid !== null &&
      east >= grid.bounds[0] &&
      west <= grid.bounds[2] &&
      north >= grid.bounds[1] &&
      south <= grid.bounds[3];

    if (grid && overlapsDem) {
      for (let row = 0; row < w; row++) {
        const lat = north - (row / (w - 1)) * (north - south);
        for (let col = 0; col < w; col++) {
          const lon = west + (col / (w - 1)) * (east - west);
          const z = sampleDemGridBilinear(grid, lon, lat);
          heights[row * w + col] = z !== null && Number.isFinite(z) ? z : 0;
        }
      }
    }

    const childMaxLevel = overlapsDem ? this.maxLevel : Math.min(8, this.maxLevel);
    return new HeightmapTerrainData({
      buffer: heights,
      width: w,
      height: w,
      childTileMask: level < childMaxLevel ? 15 : 0,
      structure: {
        heightScale: 1.0,
        heightOffset: 0.0,
        elementsPerHeight: 1,
        stride: 1,
        elementMultiplier: 256.0,
        isBigEndian: false,
      },
    });
  }
}
