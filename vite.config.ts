import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';

const cesiumSource = path.resolve(__dirname, 'node_modules/cesium/Build/Cesium');
const libredwgWasmSource = path.resolve(__dirname, 'node_modules/@mlightcad/libredwg-web/wasm');

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'serve-libredwg-wasm-dev',
        apply: 'serve',
        configureServer(server) {
          server.middlewares.use('/libredwg', (req, res, next) => {
            const reqPath = (req.url || '').split('?')[0].replace(/^\/+/, '');
            if (!reqPath || reqPath.includes('..')) {
              next();
              return;
            }
            const filePath = path.join(libredwgWasmSource, reqPath);
            if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
              if (filePath.endsWith('.wasm')) {
                res.setHeader('Content-Type', 'application/wasm');
              } else if (filePath.endsWith('.js')) {
                res.setHeader('Content-Type', 'application/javascript');
              }
              res.setHeader('Cache-Control', 'public, max-age=86400');
              fs.createReadStream(filePath).pipe(res);
              return;
            }
            next();
          });
        },
      },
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

          // Copy LibreDWG WebAssembly binary to dist/libredwg/ for 100% offline DWG parsing in Android & Web
          const libredwgWasmFile = path.join(libredwgWasmSource, 'libredwg-web.wasm');
          if (fs.existsSync(libredwgWasmFile)) {
            const libredwgOut = path.resolve(distDir, 'libredwg');
            fs.mkdirSync(libredwgOut, { recursive: true });
            fs.copyFileSync(libredwgWasmFile, path.join(libredwgOut, 'libredwg-web.wasm'));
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
    optimizeDeps: {
      exclude: ['@mlightcad/libredwg-web'],
    },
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
