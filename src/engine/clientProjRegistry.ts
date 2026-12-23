import proj4 from 'proj4';

// Client-side surveying & regional CRS registry (mirrors server/projRegistry.ts for offline APK mode)
const STATIC_DEFS: Record<string, string> = {
  'EPSG:4258': '+proj=longlat +ellps=GRS80 +no_defs +type=crs',
  'EPSG:4269': '+proj=longlat +datum=NAD83 +no_defs +type=crs',
  'EPSG:3035': '+proj=laea +lat_0=52 +lon_0=10 +x_0=4321000 +y_0=3210000 +ellps=GRS80 +units=m +no_defs +type=crs',
  'EPSG:25832': '+proj=utm +zone=32 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs +type=crs',
  'EPSG:25833': '+proj=utm +zone=33 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs +type=crs',
  'EPSG:2154': '+proj=lcc +lat_0=46.5 +lon_0=3 +lat_1=49 +lat_2=44 +x_0=700000 +y_0=6600000 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs +type=crs',
  'EPSG:2056': '+proj=somerc +lat_0=46.9524055555556 +lon_0=7.43958333333333 +k_0=1 +x_0=2600000 +y_0=1200000 +ellps=bessel +towgs84=674.374,15.056,405.346,0,0,0,0 +units=m +no_defs +type=crs',
  'EPSG:27700': '+proj=tmerc +lat_0=49 +lon_0=-2 +k=0.9996012717 +x_0=400000 +y_0=-100000 +ellps=airy +datum=OSGB36 +units=m +no_defs +type=crs',
  // Middle East & North Africa surveying CRS
  'EPSG:22992': '+proj=tmerc +lat_0=30 +lon_0=31 +k=1 +x_0=615000 +y_0=810000 +ellps=helmert +towgs84=-146.21,112.63,4.05,0,0,0,0 +units=m +no_defs +type=crs',
  'EPSG:22993': '+proj=tmerc +lat_0=30 +lon_0=27 +k=1 +x_0=700000 +y_0=200000 +ellps=helmert +towgs84=-146.21,112.63,4.05,0,0,0,0 +units=m +no_defs +type=crs',
  'EPSG:22994': '+proj=tmerc +lat_0=30 +lon_0=35 +k=1 +x_0=300000 +y_0=1100000 +ellps=helmert +towgs84=-146.21,112.63,4.05,0,0,0,0 +units=m +no_defs +type=crs',
  'EPSG:3997': '+proj=tmerc +lat_0=0 +lon_0=55.3333333333333 +k=1 +x_0=500000 +y_0=0 +datum=WGS84 +units=m +no_defs +type=crs',
  'EPSG:20437': '+proj=utm +zone=37 +ellps=intl +towgs84=-143,-236,7,0,0,0,0 +units=m +no_defs +type=crs',
  'EPSG:20438': '+proj=utm +zone=38 +ellps=intl +towgs84=-143,-236,7,0,0,0,0 +units=m +no_defs +type=crs',
  'EPSG:20439': '+proj=utm +zone=39 +ellps=intl +towgs84=-143,-236,7,0,0,0,0 +units=m +no_defs +type=crs',
  'EPSG:28191': '+proj=cass +lat_0=31.7340969444444 +lon_0=35.2120805555556 +x_0=170251.555 +y_0=126867.909 +a=6378300.789 +b=6356566.435 +towgs84=-275.722,94.7824,340.894,-8.001,-4.42,-11.821,1 +units=m +no_defs +type=crs',
  'EPSG:26191': '+proj=lcc +lat_1=33.3 +lat_0=33.3 +lon_0=-5.4 +k_0=0.999625769 +x_0=500000 +y_0=300000 +ellps=clrk80ign +towgs84=31,146,47,0,0,0,0 +units=m +no_defs +type=crs',
  // Additional GCC / MENA & international surveying CRS
  'EPSG:20436': '+proj=utm +zone=36 +ellps=intl +towgs84=-143,-236,7,0,0,0,0 +units=m +no_defs +type=crs',
  'EPSG:22991': '+proj=tmerc +lat_0=30 +lon_0=27 +k=1 +x_0=700000 +y_0=200000 +ellps=helmert +towgs84=-146.21,112.63,4.05,0,0,0,0 +units=m +no_defs +type=crs',
  'EPSG:2932': '+proj=tmerc +lat_0=24.45 +lon_0=51.2166666666667 +k=0.99999 +x_0=200000 +y_0=300000 +ellps=intl +towgs84=-119.4248,-303.65872,-11.00061,1.164298,0.174458,1.096259,3.657065 +units=m +no_defs +type=crs',
  'EPSG:3440': '+proj=utm +zone=40 +ellps=WGS84 +datum=WGS84 +units=m +no_defs +type=crs',
  'EPSG:3040': '+proj=utm +zone=40 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs +type=crs',
  'EPSG:31983': '+proj=utm +zone=23 +south +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs +type=crs',
  'EPSG:32640': '+proj=utm +zone=40 +datum=WGS84 +units=m +no_defs +type=crs',
  'EPSG:32641': '+proj=utm +zone=41 +datum=WGS84 +units=m +no_defs +type=crs',
  'EPSG:32635': '+proj=utm +zone=35 +datum=WGS84 +units=m +no_defs +type=crs',
  'EPSG:32634': '+proj=utm +zone=34 +datum=WGS84 +units=m +no_defs +type=crs',
  'EPSG:32633': '+proj=utm +zone=33 +datum=WGS84 +units=m +no_defs +type=crs',
  'EPSG:32632': '+proj=utm +zone=32 +datum=WGS84 +units=m +no_defs +type=crs',
  'EPSG:32631': '+proj=utm +zone=31 +datum=WGS84 +units=m +no_defs +type=crs',
  'EPSG:32630': '+proj=utm +zone=30 +datum=WGS84 +units=m +no_defs +type=crs',
  'EPSG:3857': '+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +wktext +no_defs +type=crs',
  'EPSG:4326': '+proj=longlat +datum=WGS84 +no_defs +type=crs',
};

for (const [code, def] of Object.entries(STATIC_DEFS)) {
  proj4.defs(code, def);
}

export function registerCustomProjDef(key: string, proj4Def: string): string {
  const cleanKey = key.trim();
  if (!cleanKey || !proj4Def.trim()) return 'EPSG:4326';
  proj4.defs(cleanKey, proj4Def.trim());
  return cleanKey;
}

export function isRegisteredCrs(code: string): boolean {
  return Boolean(code && proj4.defs(code));
}

export function ensureClientEpsg(epsgInput: number | string): string {
  if (typeof epsgInput === 'string') {
    const trimmed = epsgInput.trim();
    if (trimmed && proj4.defs(trimmed)) {
      return trimmed;
    }
    if (trimmed.toUpperCase() === 'CRS84' || trimmed.toUpperCase() === 'OGC:CRS84') {
      return 'EPSG:4326';
    }
  }

  const numeric =
    typeof epsgInput === 'number'
      ? epsgInput
      : Number(String(epsgInput).replace(/^EPSG:/i, '').trim());

  if (!Number.isFinite(numeric)) {
    return 'EPSG:4326';
  }

  const code = `EPSG:${numeric}`;
  if (proj4.defs(code)) {
    return code;
  }

  // WGS84 UTM North (32601 - 32660)
  if (numeric >= 32601 && numeric <= 32660) {
    const zone = numeric - 32600;
    proj4.defs(code, `+proj=utm +zone=${zone} +datum=WGS84 +units=m +no_defs +type=crs`);
    return code;
  }

  // WGS84 UTM South (32701 - 32760)
  if (numeric >= 32701 && numeric <= 32760) {
    const zone = numeric - 32700;
    proj4.defs(code, `+proj=utm +zone=${zone} +south +datum=WGS84 +units=m +no_defs +type=crs`);
    return code;
  }

  return 'EPSG:4326';
}

export function detectClientEpsgFromGeoKeys(geoKeys: Record<string, unknown> | null | undefined): {
  epsgCode: number;
  crsLabel: string;
} {
  if (!geoKeys) {
    return { epsgCode: 4326, crsLabel: 'EPSG:4326' };
  }
  const projected = typeof geoKeys.ProjectedCSTypeGeoKey === 'number' ? geoKeys.ProjectedCSTypeGeoKey : null;
  const geographic = typeof geoKeys.GeographicTypeGeoKey === 'number' ? geoKeys.GeographicTypeGeoKey : null;

  if (projected && projected !== 32767) {
    return { epsgCode: projected, crsLabel: ensureClientEpsg(projected) };
  }
  if (geographic && geographic !== 32767) {
    return { epsgCode: geographic, crsLabel: ensureClientEpsg(geographic) };
  }
  return { epsgCode: 4326, crsLabel: 'EPSG:4326' };
}

export function createProjector(fromCrs: string, toCrs = 'EPSG:4326'): (xy: [number, number]) => [number, number] {
  const src = ensureClientEpsg(fromCrs);
  const dst = ensureClientEpsg(toCrs);
  if (src === dst) {
    return (xy) => xy;
  }
  const converter = proj4(src, dst);
  return (xy) => converter.forward(xy) as [number, number];
}
