import fs from 'node:fs';
import path from 'node:path';

/**
 * Generates official GeoSurvey Android launcher icons, adaptive foreground/background XML,
 * monochrome notification icon, and dark splash screen resources from assets/geosurvey-icon.jpg.
 *
 * Uses `sharp` (installed via `npm install --no-save sharp` in CI or locally).
 */
async function main() {
  const { default: sharp } = await import('sharp');

  const sourceIcon = path.resolve(process.cwd(), 'assets', 'geosurvey-icon.jpg');
  const fallbackIconDir = path.resolve(process.cwd(), 'src', 'assets', 'images');
  let inputPath = sourceIcon;

  if (!fs.existsSync(inputPath) && fs.existsSync(fallbackIconDir)) {
    const match = fs.readdirSync(fallbackIconDir).find((f) => f.startsWith('geosurvey_app_icon'));
    if (match) inputPath = path.join(fallbackIconDir, match);
  }

  if (!fs.existsSync(inputPath)) {
    console.error(`Error: Source icon not found at ${sourceIcon}`);
    process.exit(1);
  }

  const androidRes = path.resolve(process.cwd(), 'android', 'app', 'src', 'main', 'res');
  if (!fs.existsSync(androidRes)) {
    console.error(`Error: Android res directory not found at ${androidRes}`);
    process.exit(1);
  }

  const bgColor = { r: 9, g: 12, b: 16, alpha: 1 }; // #090C10

  // 1. Standard legacy & round mipmap icons
  const launcherSizes = {
    'mipmap-mdpi': 48,
    'mipmap-hdpi': 72,
    'mipmap-xhdpi': 96,
    'mipmap-xxhdpi': 144,
    'mipmap-xxxhdpi': 192,
  };

  for (const [folder, size] of Object.entries(launcherSizes)) {
    const dir = path.join(androidRes, folder);
    fs.mkdirSync(dir, { recursive: true });

    // Square legacy launcher icon
    await sharp(inputPath)
      .resize(size, size, { fit: 'cover' })
      .png()
      .toFile(path.join(dir, 'ic_launcher.png'));

    // Circular round launcher icon (with crisp alpha mask)
    const circleMask = Buffer.from(
      `<svg width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="#fff"/></svg>`
    );
    await sharp(inputPath)
      .resize(size, size, { fit: 'cover' })
      .composite([{ input: circleMask, blend: 'dest-in' }])
      .png()
      .toFile(path.join(dir, 'ic_launcher_round.png'));
  }

  // 2. Android Adaptive Icon foreground (108dp canvas with ~68% safe zone emblem)
  const foregroundSizes = {
    'mipmap-mdpi': 108,
    'mipmap-hdpi': 162,
    'mipmap-xhdpi': 216,
    'mipmap-xxhdpi': 324,
    'mipmap-xxxhdpi': 432,
  };

  for (const [folder, canvasSize] of Object.entries(foregroundSizes)) {
    const dir = path.join(androidRes, folder);
    fs.mkdirSync(dir, { recursive: true });
    const innerSize = Math.round(canvasSize * 0.72);
    const innerBuf = await sharp(inputPath)
      .resize(innerSize, innerSize, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toBuffer();

    await sharp({
      create: {
        width: canvasSize,
        height: canvasSize,
        channels: 4,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      },
    })
      .composite([{ input: innerBuf, gravity: 'center' }])
      .png()
      .toFile(path.join(dir, 'ic_launcher_foreground.png'));
  }

  // 3. Adaptive Icon XML & solid obsidian background (#090C10)
  const valuesDir = path.join(androidRes, 'values');
  fs.mkdirSync(valuesDir, { recursive: true });
  fs.writeFileSync(
    path.join(valuesDir, 'ic_launcher_background.xml'),
    `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">#090C10</color>
</resources>
`,
    'utf8'
  );

  const anydpiDir = path.join(androidRes, 'mipmap-anydpi-v26');
  fs.mkdirSync(anydpiDir, { recursive: true });
  const adaptiveXml = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
</adaptive-icon>
`;
  fs.writeFileSync(path.join(anydpiDir, 'ic_launcher.xml'), adaptiveXml, 'utf8');
  fs.writeFileSync(path.join(anydpiDir, 'ic_launcher_round.xml'), adaptiveXml, 'utf8');

  // 4. White monochrome notification status bar icon (ic_stat_geosurvey.png)
  // Extracts bright emblem strokes into crisp white alpha silhouette per Android notification guidelines
  const notifDensities = {
    'drawable-mdpi': 24,
    'drawable-hdpi': 36,
    'drawable-xhdpi': 48,
    'drawable-xxhdpi': 72,
    'drawable-xxxhdpi': 96,
  };

  for (const [folder, size] of Object.entries(notifDensities)) {
    const dir = path.join(androidRes, folder);
    fs.mkdirSync(dir, { recursive: true });

    const { data, info } = await sharp(inputPath)
      .resize(size, size, { fit: 'cover' })
      .grayscale()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const rgba = Buffer.alloc(info.width * info.height * 4);
    for (let i = 0; i < data.length; i++) {
      const lum = data[i];
      // Boost cyan/white lines against dark #090C10 background into crisp white alpha
      const alpha = lum < 36 ? 0 : Math.min(255, Math.round(((lum - 36) / 140) * 255));
      rgba[i * 4] = 255;
      rgba[i * 4 + 1] = 255;
      rgba[i * 4 + 2] = 255;
      rgba[i * 4 + 3] = alpha;
    }

    await sharp(rgba, { raw: { width: info.width, height: info.height, channels: 4 } })
      .png()
      .toFile(path.join(dir, 'ic_stat_geosurvey.png'));
  }

  // Also place a default drawable/ic_stat_geosurvey.png (96x96)
  const defaultDrawable = path.join(androidRes, 'drawable');
  fs.mkdirSync(defaultDrawable, { recursive: true });
  fs.copyFileSync(
    path.join(androidRes, 'drawable-xxxhdpi', 'ic_stat_geosurvey.png'),
    path.join(defaultDrawable, 'ic_stat_geosurvey.png')
  );

  // 5. Generate crisp dark Splash Screen images centered with the GeoSurvey logo
  const splashConfigs = [
    { folder: 'drawable', w: 480, h: 800 },
    { folder: 'drawable-port-mdpi', w: 320, h: 480 },
    { folder: 'drawable-port-hdpi', w: 480, h: 800 },
    { folder: 'drawable-port-xhdpi', w: 720, h: 1280 },
    { folder: 'drawable-port-xxhdpi', w: 960, h: 1600 },
    { folder: 'drawable-port-xxxhdpi', w: 1280, h: 1920 },
    { folder: 'drawable-land-mdpi', w: 480, h: 320 },
    { folder: 'drawable-land-hdpi', w: 800, h: 480 },
    { folder: 'drawable-land-xhdpi', w: 1280, h: 720 },
    { folder: 'drawable-land-xxhdpi', w: 1600, h: 960 },
    { folder: 'drawable-land-xxxhdpi', w: 1920, h: 1280 },
  ];

  for (const cfg of splashConfigs) {
    const dir = path.join(androidRes, cfg.folder);
    fs.mkdirSync(dir, { recursive: true });
    const logoSize = Math.round(Math.min(cfg.w, cfg.h) * 0.42);
    const logoBuf = await sharp(inputPath)
      .resize(logoSize, logoSize, { fit: 'contain' })
      .png()
      .toBuffer();

    await sharp({
      create: {
        width: cfg.w,
        height: cfg.h,
        channels: 4,
        background: bgColor,
      },
    })
      .composite([{ input: logoBuf, gravity: 'center' }])
      .png()
      .toFile(path.join(dir, 'splash.png'));
  }

  console.log('Generated all Android launcher, adaptive, notification, and splash screen icons.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
