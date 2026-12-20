declare module 'shpjs' {
  export default function shp(
    base: ArrayBuffer | string,
    whiteList?: string[]
  ): Promise<Record<string, unknown> | Array<Record<string, unknown>>>;
}
