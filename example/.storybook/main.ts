import type { StorybookConfig } from '@storybook/react-vite';

const config: StorybookConfig = {
  framework: '@storybook/react-vite',
  stories: ['../src/**/*.stories.tsx'],
  addons: [
    '@storybook/addon-vitest',
    {
      name: 'storybook-addon-convex',
      // The file that tells the addon about your schema, functions and components.
      options: { backend: '.storybook/convex.backend.ts' },
    },
  ],
};

export default config;
