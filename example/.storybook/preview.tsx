import addonVitest from '@storybook/addon-vitest';
import { definePreview } from '@storybook/react-vite';
import { convexAddon } from 'storybook-addon-convex';

import '../src/styles.css';

// CSF Factories: the addons' annotations come from this list, and `convexAddon()` types the `convex` parameter.
export default definePreview({
  addons: [addonVitest(), convexAddon()],
  parameters: {
    layout: 'padded',
  },
});
