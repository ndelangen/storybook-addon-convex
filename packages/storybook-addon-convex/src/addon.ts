import { definePreviewAddon } from 'storybook/internal/csf';

import * as annotations from './preview';
import type { ConvexParameters } from './preview';

/** What the addon adds to a CSF Factories preview: a typed `convex` parameter. */
export type ConvexTypes = { parameters: { convex?: ConvexParameters } };

/**
 * The addon for a CSF Factories (CSF 4) preview, which takes its addons' annotations from `definePreview`
 * instead of the preset: `definePreview({ addons: [convexAddon()] })`.
 */
export default function convexAddon() {
  return definePreviewAddon<ConvexTypes>(annotations);
}
