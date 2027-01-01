import { storybookTest } from '@storybook/addon-vitest/vitest-plugin';
import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

// `npm test` runs every story, with its play function, in a real browser, and the addon's own
// unit tests in Node.
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          root: '../packages/storybook-addon-convex',
          include: ['test/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        extends: true,
        plugins: [storybookTest({ configDir: '.storybook' })],
        test: {
          name: 'storybook',
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(
              process.env.PLAYWRIGHT_CHROMIUM_PATH
                ? { launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } }
                : {}
            ),
            instances: [{ browser: 'chromium' }],
          },
        },
      },
    ],
  },
});
