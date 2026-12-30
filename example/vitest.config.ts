import { storybookTest } from '@storybook/addon-vitest/vitest-plugin';
import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

// `npm test` runs every story, with its play function, in a real browser.
export default defineConfig({
  test: {
    projects: [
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
