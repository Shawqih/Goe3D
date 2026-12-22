/**
 * Official AutoCAD 256-color ACI (AutoCAD Color Index) palette & TrueColor helpers.
 * Guarantees 100% color fidelity across DWG (LibreDWG), DXF, KML, and GeoJSON layers.
 */

const ACI_STANDARD_1_9: Record<number, string> = {
  1: '#FF0000', // Red
  2: '#FFFF00', // Yellow
  3: '#00FF00', // Green
  4: '#00FFFF', // Cyan
  5: '#0000FF', // Blue
  6: '#FF00FF', // Magenta
  7: '#FFFFFF', // White / Black
  8: '#808080', // Dark Gray
  9: '#C0C0C0', // Light Gray
};

const ACI_GRAYS_250_255: Record<number, string> = {
  250: '#333333',
  251: '#505050',
  252: '#696969',
  253: '#828282',
  254: '#BEBEBE',
  255: '#FFFFFF',
};

// Official AutoCAD 24-hue × 5-value × 2-saturation RGB matrix for ACI 10..249
// Generated to match AutoCAD / Civil 3D / BricsCAD exact index values.
const ACI_10_249_MATRIX: ReadonlyArray<string> = [
  '#FF0000','#FFAAAA','#BD0000','#BD7E7E','#810000','#815656','#680000','#684545','#4F0000','#4F3535', // 10-19
  '#FF3F00','#FFBFAA','#BD2E00','#BD8E7E','#811F00','#816156','#681900','#684E45','#4F1300','#4F3B35', // 20-29
  '#FF7F00','#FFD4AA','#BD5E00','#BD9E7E','#814000','#816B56','#683400','#685645','#4F2700','#4F4235', // 30-39
  '#FFBF00','#FFEAAA','#BD8E00','#BDAD7E','#816000','#817656','#684E00','#685F45','#4F3B00','#4F4935', // 40-49
  '#FFFF00','#FFFFAA','#BDBD00','#BDBD7E','#818100','#818156','#686800','#686845','#4F4F00','#4F4F35', // 50-59
  '#BFFF00','#EAFFAA','#8EBD00','#ADBD7E','#608100','#768156','#4E6800','#5F6845','#3B4F00','#494F35', // 60-69
  '#7FFF00','#D4FFAA','#5EBD00','#9EBD7E','#408100','#6B8156','#346800','#566845','#274F00','#424F35', // 70-79
  '#3FFF00','#BFFFAA','#2EBD00','#8EBD7E','#1F8100','#618156','#196800','#4E6845','#134F00','#3B4F35', // 80-89
  '#00FF00','#AAFFAA','#00BD00','#7EBD7E','#008100','#568156','#006800','#456845','#004F00','#354F35', // 90-99
  '#00FF3F','#AAFFBF','#00BD2E','#7EBD8E','#00811F','#568161','#006819','#45684E','#004F13','#354F3B', // 100-109
  '#00FF7F','#AAFFD4','#00BD5E','#7EBD9E','#008140','#56816B','#006834','#456856','#004F27','#354F42', // 110-119
  '#00FFBF','#AAFFEA','#00BD8E','#7EBDAD','#008160','#568176','#00684E','#45685F','#004F3B','#354F49', // 120-129
  '#00FFFF','#AAFFFF','#00BDBD','#7EBDBD','#008181','#568181','#006868','#456868','#004F4F','#354F4F', // 130-139
  '#00BFFF','#AAEAFF','#008EBD','#7EADBD','#006081','#567681','#004E68','#455F68','#003B4F','#35494F', // 140-149
  '#007FFF','#AAD4FF','#005EBD','#7E9EBD','#004081','#566B81','#003468','#455668','#00274F','#35424F', // 150-159
  '#003FFF','#AABFFF','#002EBD','#7E8EBD','#001F81','#566181','#001968','#454E68','#00134F','#353B4F', // 160-169
  '#0000FF','#AAAAFF','#0000BD','#7E7EBD','#000081','#565681','#000068','#454568','#00004F','#35354F', // 170-179
  '#3F00FF','#BFAAFF','#2E00BD','#8E7EBD','#1F0081','#615681','#190068','#4E4568','#13004F','#3B354F', // 180-189
  '#7F00FF','#D4AAFF','#5E00BD','#9E7EBD','#400081','#6B5681','#340068','#564568','#27004F','#42354F', // 190-199
  '#BF00FF','#EAAAFF','#8E00BD','#AD7EBD','#600081','#765681','#4E0068','#5F4568','#3B004F','#49354F', // 200-209
  '#FF00FF','#FFAAFF','#BD00BD','#BD7EBD','#810081','#815681','#680068','#684568','#4F004F','#4F354F', // 210-219
  '#FF00BF','#FFAAEA','#BD008E','#BD7EAD','#810060','#815676','#68004E','#68455F','#4F003B','#4F3549', // 220-229
  '#FF007F','#FFAAD4','#BD005E','#BD7E9E','#810040','#81566B','#680034','#684556','#4F0027','#4F3542', // 230-239
  '#FF003F','#FFAABF','#BD002E','#BD7E8E','#81001F','#815661','#680019','#68454E','#4F0013','#4F353B', // 240-249
];

/**
 * Convert an AutoCAD Color Index (ACI 1..255) to exact `#RRGGBB` hex.
 * Returns `null` for `0` (BYBLOCK), `256` (BYLAYER), or invalid numbers.
 * Negative values are valid in DXF LAYER tables (indicating a turned-off layer).
 */
export function aciToHex(index: number | undefined | null): string | null {
  if (typeof index !== 'number' || !Number.isFinite(index)) return null;
  const abs = Math.abs(Math.trunc(index));
  if (abs === 0 || abs >= 256) return null;
  if (ACI_STANDARD_1_9[abs]) return ACI_STANDARD_1_9[abs];
  if (abs >= 10 && abs <= 249) return ACI_10_249_MATRIX[abs - 10] || null;
  if (ACI_GRAYS_250_255[abs]) return ACI_GRAYS_250_255[abs];
  return null;
}

/**
 * Convert a 24-bit AutoCAD TrueColor integer (DXF group 420 / LibreDWG `color`) to `#RRGGBB`.
 */
export function rgbIntToHex(rgb: number | undefined | null): string | null {
  if (typeof rgb !== 'number' || !Number.isFinite(rgb)) return null;
  const masked = Math.floor(rgb) & 0xffffff;
  if (masked <= 0) return null;
  return `#${masked.toString(16).padStart(6, '0').toUpperCase()}`;
}

/**
 * Resolve effective AutoCAD CAD entity color following official AutoCAD precedence:
 * 1. Explicit 24-bit TrueColor (group 420 / entity.color) when colorIndex isn't BYLAYER
 * 2. Explicit ACI index (1..255)
 * 3. BYBLOCK (0) inherits parent INSERT color when available
 * 4. BYLAYER (256 or omitted) inherits layer color
 * 5. Fallback color
 */
export function resolveCadColorHex(params: {
  entityRgb?: number | null;
  entityAci?: number | null;
  layerHex?: string | null;
  blockHex?: string | null;
  fallback?: string;
}): string {
  const { entityRgb, entityAci, layerHex, blockHex, fallback = '#06B6D4' } = params;
  const aci = typeof entityAci === 'number' && Number.isFinite(entityAci) ? Math.abs(Math.trunc(entityAci)) : null;

  // TrueColor takes priority unless explicitly BYLAYER (256)
  if (aci !== 256) {
    const rgbHex = rgbIntToHex(entityRgb);
    if (rgbHex && aci === null) return rgbHex;
    // In LibreDWG, both colorIndex and RGB color may be present; prefer explicit RGB if non-standard or when colorIndex is absent
    if (rgbHex && aci !== null && aci !== 0) {
      const aciHex = aciToHex(aci);
      if (aciHex && aciHex !== rgbHex) return rgbHex;
      return aciHex || rgbHex;
    }
  }

  // Explicit ACI color (1..255)
  if (aci !== null && aci >= 1 && aci <= 255) {
    const aciHex = aciToHex(aci);
    if (aciHex) return aciHex;
  }

  // BYBLOCK (0)
  if (aci === 0 && blockHex) return blockHex;

  // BYLAYER (256 or omitted)
  if (layerHex) return layerHex;

  return fallback;
}

/**
 * Normalize a CSS hex color string (supports `#rgb`, `#rrggbb`, `#rrggbbaa`, or bare 6-char hex).
 */
export function normalizeCssColorHex(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const clean = input.trim();
  if (!clean) return null;
  if (/^#[0-9a-fA-F]{6}$/.test(clean)) return clean.toUpperCase();
  if (/^#[0-9a-fA-F]{8}$/.test(clean)) return `#${clean.slice(1, 7).toUpperCase()}`;
  if (/^#[0-9a-fA-F]{3}$/.test(clean)) {
    const r = clean[1];
    const g = clean[2];
    const b = clean[3];
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  if (/^[0-9a-fA-F]{6}$/.test(clean)) return `#${clean.toUpperCase()}`;
  return null;
}

/**
 * Convert a CSS hex color (`#RRGGBB`) to a 24-bit AutoCAD TrueColor integer (DXF group 420).
 */
export function hexToRgbInt(input: unknown): number | null {
  const norm = normalizeCssColorHex(input);
  if (!norm) return null;
  const parsed = parseInt(norm.slice(1), 16);
  return Number.isFinite(parsed) ? parsed & 0xffffff : null;
}

/**
 * Find the closest standard AutoCAD ACI index (1..255) for any `#RRGGBB` color.
 */
export function nearestAciFromHex(input: unknown, fallback = 4): number {
  const rgb = hexToRgbInt(input);
  if (rgb === null) return fallback;
  const r = (rgb >> 16) & 0xff;
  const g = (rgb >> 8) & 0xff;
  const b = rgb & 0xff;

  let bestIdx = fallback;
  let bestDist = Infinity;
  for (let i = 1; i <= 255; i++) {
    const hex = aciToHex(i);
    if (!hex) continue;
    const v = parseInt(hex.slice(1), 16);
    const dr = r - ((v >> 16) & 0xff);
    const dg = g - ((v >> 8) & 0xff);
    const db = b - (v & 0xff);
    const d = dr * dr + dg * dg + db * db;
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
      if (d === 0) break;
    }
  }
  return bestIdx;
}

export const QUICK_LAYER_SWATCHES = [
  '#EF4444', // Red
  '#F59E0B', // Amber
  '#FACC15', // Yellow
  '#22C55E', // Green
  '#06B6D4', // Cyan
  '#3B82F6', // Blue
  '#A855F7', // Purple
  '#EC4899', // Pink
  '#FFFFFF', // White
];
