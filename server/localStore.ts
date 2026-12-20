import fs from 'node:fs';
import path from 'node:path';
import type { CompiledTerrainDataset } from './terrainPipeline.ts';

export interface LocalDatasetRecord {
  id: string;
  category: 'vectors' | '3dtiles' | 'imagery';
  name: string;
  format: string;
  fileSizeBytes: number;
  attribution: string;
  license: string;
  url: string;
  bounds?: [number, number, number, number];
  sourceCrs?: string;
  createdAt: string;
}

export const GEODATA_ROOT = path.resolve(process.cwd(), 'local_geodata');

export const GEODATA_DIRS = {
  terrain: path.join(GEODATA_ROOT, 'terrain'),
  imagery: path.join(GEODATA_ROOT, 'imagery'),
  vectors: path.join(GEODATA_ROOT, 'vectors'),
  tiles3d: path.join(GEODATA_ROOT, '3dtiles'),
  dem: path.join(GEODATA_ROOT, 'dem'),
  tmp: path.join(GEODATA_ROOT, 'tmp'),
  cacheTerrarium: path.join(GEODATA_ROOT, 'cache', 'terrarium'),
  cacheOsm: path.join(GEODATA_ROOT, 'cache', 'osm'),
};

export function ensureGeodataDirs(): void {
  for (const dir of Object.values(GEODATA_DIRS)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function sanitizeId(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || `dataset-${Date.now()}`;
}

export function listTerrainDatasets(): CompiledTerrainDataset[] {
  ensureGeodataDirs();
  const entries = fs.readdirSync(GEODATA_DIRS.terrain, { withFileTypes: true });
  const results: CompiledTerrainDataset[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const metaPath = path.join(GEODATA_DIRS.terrain, entry.name, 'dataset.meta.json');
    if (fs.existsSync(metaPath)) {
      try {
        results.push(JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as CompiledTerrainDataset);
      } catch {
        // Ignore malformed metadata
      }
    }
  }

  return results.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function listLocalDatasets(): LocalDatasetRecord[] {
  ensureGeodataDirs();
  const categories: Array<{ key: 'vectors' | '3dtiles' | 'imagery'; dir: string }> = [
    { key: 'vectors', dir: GEODATA_DIRS.vectors },
    { key: '3dtiles', dir: GEODATA_DIRS.tiles3d },
    { key: 'imagery', dir: GEODATA_DIRS.imagery },
  ];

  const records: LocalDatasetRecord[] = [];
  for (const cat of categories) {
    const entries = fs.readdirSync(cat.dir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const metaPath = path.join(cat.dir, entry.name, 'dataset.meta.json');
      if (fs.existsSync(metaPath)) {
        try {
          records.push(JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as LocalDatasetRecord);
        } catch {
          // Ignore malformed metadata
        }
      }
    }
  }

  return records.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function saveLocalDatasetMeta(record: LocalDatasetRecord): void {
  const baseDir =
    record.category === 'vectors'
      ? GEODATA_DIRS.vectors
      : record.category === '3dtiles'
        ? GEODATA_DIRS.tiles3d
        : GEODATA_DIRS.imagery;
  const dir = path.join(baseDir, record.id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'dataset.meta.json'), JSON.stringify(record, null, 2));
}

export function deleteLocalDataset(category: 'terrain' | 'vectors' | '3dtiles' | 'imagery', id: string): boolean {
  const safeId = path.basename(id);
  const baseDir =
    category === 'terrain'
      ? GEODATA_DIRS.terrain
      : category === 'vectors'
        ? GEODATA_DIRS.vectors
        : category === '3dtiles'
          ? GEODATA_DIRS.tiles3d
          : GEODATA_DIRS.imagery;

  const target = path.resolve(baseDir, safeId);
  if (!target.startsWith(baseDir + path.sep)) {
    return false;
  }
  if (!fs.existsSync(target)) {
    return false;
  }
  fs.rmSync(target, { recursive: true, force: true });
  return true;
}
