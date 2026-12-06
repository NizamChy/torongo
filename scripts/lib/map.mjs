// World map: one SVG path per country, projected here at build time so the page needs no map library.

import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { geoEqualEarth, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import countries from 'i18n-iso-countries';

const require = createRequire(import.meta.url);
const W = 960, H = 470;
// Places too small for the 110m map, drawn as dots: [longitude, latitude]
const DOTS = {
  AG: [-61.8, 17.1], AW: [-70.0, 12.5], BH: [50.6, 26.0], BB: [-59.5, 13.2], BQ: [-68.3, 12.2], VG: [-64.6, 18.4],
  CV: [-23.6, 15.1], CW: [-69.0, 12.2], GF: [-53.1, 3.9], GP: [-61.5, 16.2], GU: [144.8, 13.4], HK: [114.2, 22.3],
  MV: [73.5, 4.2], MT: [14.4, 35.9], MQ: [-61.0, 14.6], MC: [7.4, 43.7], KN: [-62.7, 17.3], LC: [-61.0, 13.9],
  SM: [12.5, 43.9], SG: [103.8, 1.35], SX: [-63.1, 18.0], VA: [12.45, 41.9], AD: [1.5, 42.5], LI: [9.55, 47.15],
  BM: [-64.75, 32.3], KY: [-81.25, 19.3], MU: [57.55, -20.25], SC: [55.45, -4.6], KM: [43.3, -11.7], ST: [6.6, 0.25],
  TO: [-175.2, -21.2], WS: [-172.1, -13.75], FM: [158.2, 6.9], PF: [-149.4, -17.6], RE: [55.5, -21.1], YT: [45.15, -12.8],
  DM: [-61.35, 15.4], GD: [-61.7, 12.1], VC: [-61.2, 13.25], TT: [-61.3, 10.45], MO: [113.55, 22.2], BN: [114.7, 4.5],
  FO: [-6.9, 62.0], GI: [-5.35, 36.14], JE: [-2.1, 49.2], GG: [-2.6, 49.45], IM: [-4.5, 54.2], VI: [-64.9, 18.3], AS: [-170.7, -14.3],
  MP: [145.7, 15.2], PW: [134.5, 7.5], MH: [171.2, 7.1], KI: [173.0, 1.4], TV: [179.2, -8.5], NR: [166.9, -0.5],
};

/** Returns { w, h, paths: { [code]: d }, dots: { [code]: [x, y] } }, codes as iptv-org writes them. */
export async function buildMap(countryCodes) {
  const topo = JSON.parse(await readFile(require.resolve('world-atlas/countries-110m.json'), 'utf8'));
  const geo = feature(topo, topo.objects.countries);
  geo.features = geo.features.filter((f) => f.properties.name !== 'Antarctica');
  const projection = geoEqualEarth().fitSize([W, H], geo);
  const path = geoPath(projection);
  path.digits?.(1);
  const wanted = new Set(countryCodes);
  const paths = {};
  for (const f of geo.features) {
    let code = f.id ? countries.numericToAlpha2(f.id) : undefined;
    if (!code && f.properties.name === 'Kosovo') code = 'XK';
    if (code === 'GB') code = 'UK'; // iptv-org's code for the United Kingdom
    const d = path(f);
    if (!d) continue;
    // keep every country so the map reads as a world; ones without channels are drawn muted
    paths[code ?? `_${f.properties.name}`] = d.replace(/(\.\d)\d+/g, '$1');
  }
  const dots = {};
  for (const c of wanted) {
    if (paths[c] || !DOTS[c]) continue;
    const [x, y] = projection(DOTS[c]);
    dots[c] = [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
  }
  return { w: W, h: H, paths, dots, missing: [...wanted].filter((c) => !paths[c] && !dots[c]) };
}
