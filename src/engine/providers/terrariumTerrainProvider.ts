import {
  Credit,
  Ellipsoid,
  Event,
  HeightmapTerrainData,
  TerrainData,
  TerrainProvider,
  WebMercatorTilingScheme,
  type Request,
  type TileAvailability,
} from 'cesium';

/**
 * Real-world global DEM TerrainProvider powered by AWS Open Data Terrarium PNG tiles
 * (SRTM, GMTED, and Copernicus/ALOS composites) proxied and cached locally at /api/terrain/terrarium.
 * Zero Cesium ion dependency or API keys required.
 */
export class TerrariumTerrainProvider implements TerrainProvider {
  readonly errorEvent = new Event<TerrainProvider.ErrorEvent>();
  readonly credit: Credit;
  readonly tilingScheme: WebMercatorTilingScheme;
  readonly hasWaterMask = false;
  readonly hasVertexNormals = false;
  readonly availability: TileAvailability | undefined = undefined;

  private readonly tileWidth = 65;
  private readonly maxLevel = 14;
  private readonly baseUrl: string;
  private readonly levelZeroGeometricError: number;

  constructor(options?: { baseUrl?: string; creditText?: string }) {
    this.baseUrl = options?.baseUrl || '/api/terrain/terrarium';
    this.credit = new Credit(
      options?.creditText || 'Terrain: Mapzen/AWS Open Data Terrarium (SRTM, GMTED, Copernicus)',
      true
    );
    this.tilingScheme = new WebMercatorTilingScheme({ ellipsoid: Ellipsoid.WGS84 });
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
    const maxTiles = 1 << level;
    return x >= 0 && x < maxTiles && y >= 0 && y < maxTiles;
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

    const url = `${this.baseUrl}/${level}/${x}/${y}.png`;
    return this.fetchAndDecodeTile(url, level);
  }

  private async fetchAndDecodeTile(url: string, level: number): Promise<TerrainData> {
    const resp = await fetch(url);
    if (!resp.ok) {
      throw new Error(`Terrarium tile HTTP ${resp.status} for ${url}`);
    }

    const blob = await resp.blob();
    const bitmap = await createImageBitmap(blob);

    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bitmap.close();
      throw new Error('Unable to acquire 2D context for DEM decoding.');
    }

    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();

    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const srcW = canvas.width;
    const srcH = canvas.height;
    const gridW = this.tileWidth;
    const heights = new Float32Array(gridW * gridW);

    for (let row = 0; row < gridW; row++) {
      const sy = Math.min(srcH - 1, Math.round((row / (gridW - 1)) * (srcH - 1)));
      for (let col = 0; col < gridW; col++) {
        const sx = Math.min(srcW - 1, Math.round((col / (gridW - 1)) * (srcW - 1)));
        const idx = (sy * srcW + sx) * 4;
        const r = imgData[idx];
        const g = imgData[idx + 1];
        const b = imgData[idx + 2];
        // Terrarium encoding: meters = (R * 256 + G + B / 256) - 32768
        const elev = r * 256 + g + b / 256 - 32768;
        heights[row * gridW + col] = Number.isFinite(elev) ? elev : 0;
      }
    }

    return new HeightmapTerrainData({
      buffer: heights,
      width: gridW,
      height: gridW,
      childTileMask: level < this.maxLevel ? 15 : 0,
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
