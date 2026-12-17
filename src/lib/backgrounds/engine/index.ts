export * from './types';
export { composeBackground, BackgroundSpecError, type ComposeOptions, type ComposeResult } from './compose';
export { layoutFigures, surfaceFamily, SKEW } from './layout';
export { headCentres, measureSpread, measureVisibility, type FigureSpread, type FigureVisibility } from './visibility';
export { cellFor, resolveFrame } from './figure';
export { Raster } from './raster';
export {
  chainPlateSources,
  createManifestPlateSource,
  isPlateManifest,
  toID,
  type DecodedImage,
  type PlateEntry,
  type PlateKind,
  type PlateManifest,
  type PlateSource,
} from './plate-source';
