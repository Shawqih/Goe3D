import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';

const cesiumSource = path.resolve(__dirname, 'node_modules/cesium/Build/Cesium');

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'copy-cesium-and-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          if (!fs.existsSync(distDir)) {
            return;
          }

          // Copy Cesium static Workers, ThirdParty, Assets, and Widgets to dist/cesium/
          const cesiumOut = path.resolve(distDir, 'cesium');
          for (const dir of ['Workers', 'ThirdParty', 'Assets', 'Widgets']) {
            const src = path.join(cesiumSource, dir);
            const dest = path.join(cesiumOut, dir);
            if (fs.existsSync(src)) {
              fs.cpSync(src, dest, { recursive: true, force: true });
            }
          }

          // Copy unbundled src/assets if present
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
        },
      },
    ],
    define: {
      CESIUM_BASE_URL: JSON.stringify('/cesium/'),
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
