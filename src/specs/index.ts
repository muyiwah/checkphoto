import bundled from './specs.json';
import { parseSpecs, type PhotoSpec } from './spec';

export * from './spec';

/** The specs shipped with the app (offline fallback for Remote Config). */
export const BUNDLED_SPECS: PhotoSpec[] = parseSpecs(bundled);

export const findSpec = (specs: PhotoSpec[], id: string): PhotoSpec | undefined =>
  specs.find((s) => s.id === id);
