import proj4 from 'proj4';

// Register surveying & regional projections beyond proj4 built-ins (EPSG:4326, EPSG:3857)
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
};

for (const [code, def] of Object.entries(STATIC_DEFS)) {
  proj4.defs(code, def);
}

export function ensureEpsgRegistered(epsgInput: number | string): string {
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

export function detectEpsgFromGeoKeys(geoKeys: Record<string, unknown> | null | undefined): {
  epsgCode: number;
  crsLabel: string;
} {
  if (!geoKeys) {
    return { epsgCode: 4326, crsLabel: 'EPSG:4326' };
  }
  const projected = typeof geoKeys.ProjectedCSTypeGeoKey === 'number' ? geoKeys.ProjectedCSTypeGeoKey : null;
  const geographic = typeof geoKeys.GeographicTypeGeoKey === 'number' ? geoKeys.GeographicTypeGeoKey : null;

  if (projected && projected !== 32767) {
    const label = ensureEpsgRegistered(projected);
    return { epsgCode: projected, crsLabel: label };
  }
  if (geographic && geographic !== 32767) {
    const label = ensureEpsgRegistered(geographic);
    return { epsgCode: geographic, crsLabel: label };
  }
  return { epsgCode: 4326, crsLabel: 'EPSG:4326' };
}

export function reprojectCoords(fromCrs: string, toCrs: string, xy: [number, number]): [number, number] {
  const normalizedFrom = ensureEpsgRegistered(fromCrs);
  const normalizedTo = ensureEpsgRegistered(toCrs);
  if (normalizedFrom === normalizedTo) {
    return xy;
  }
  return proj4(normalizedFrom, normalizedTo, xy);
}
