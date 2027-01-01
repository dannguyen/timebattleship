import { defineConfig } from 'vitest/config';
import { viteSingleFile } from 'vite-plugin-singlefile';

// The build is one self-contained index.html, so it can be opened or hosted anywhere.
export default defineConfig({
  plugins: [viteSingleFile()],
  // Other working copies of the repo live under .claude.
  test: { exclude: ['node_modules/**', '.claude/**'] },
  build: { chunkSizeWarningLimit: 2000 },
});
