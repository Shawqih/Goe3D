import fs from 'node:fs';
import path from 'node:path';

const androidRoot = path.resolve(process.cwd(), 'android');
if (!fs.existsSync(androidRoot)) {
  console.error('Error: android/ directory not found. Run "npx cap add android" first.');
  process.exit(1);
}

const appName = process.env.ANDROID_APP_NAME || 'GeoSurvey';
const appId = process.env.ANDROID_APP_ID || 'org.geosurvey.engine';
const versionCode = Number.parseInt(process.env.ANDROID_VERSION_CODE || '1', 10) || 1;
const versionName = process.env.ANDROID_VERSION_NAME || '1.0.0';
const minSdk = process.env.ANDROID_MIN_SDK || '26';
const targetSdk = process.env.ANDROID_TARGET_SDK || '34';
const enableReleaseSigning = process.env.ENABLE_RELEASE_SIGNING === 'true';

// 1. Configure SDK versions in android/variables.gradle
const variablesGradlePath = path.join(androidRoot, 'variables.gradle');
if (fs.existsSync(variablesGradlePath)) {
  let content = fs.readFileSync(variablesGradlePath, 'utf8');
  content = content.replace(/minSdkVersion\s*=\s*\d+/, `minSdkVersion = ${minSdk}`);
  content = content.replace(/compileSdkVersion\s*=\s*\d+/, `compileSdkVersion = ${targetSdk}`);
  content = content.replace(/targetSdkVersion\s*=\s*\d+/, `targetSdkVersion = ${targetSdk}`);
  fs.writeFileSync(variablesGradlePath, content, 'utf8');
  console.log(`Updated variables.gradle (minSdk=${minSdk}, targetSdk=${targetSdk})`);
}

// 2. Configure AndroidManifest.xml (RTL Arabic, WebGL hardware acceleration, permissions, cleartext LAN support)
const manifestPath = path.join(androidRoot, 'app', 'src', 'main', 'AndroidManifest.xml');
if (fs.existsSync(manifestPath)) {
  let manifest = fs.readFileSync(manifestPath, 'utf8');

  const requiredPermissions = [
    '<uses-permission android:name="android.permission.INTERNET" />',
    '<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />',
    '<uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />',
    '<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />',
    '<uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />',
    '<uses-feature android:glEsVersion="0x00020000" android:required="true" />',
  ];

  for (const perm of requiredPermissions) {
    const attrMatch = perm.match(/android:name="([^"]+)"|android:glEsVersion="([^"]+)"/);
    const key = attrMatch ? attrMatch[1] || attrMatch[2] : perm;
    if (!manifest.includes(key)) {
      manifest = manifest.replace('</manifest>', `    ${perm}\n</manifest>`);
    }
  }

  // Ensure <application ...> attributes for RTL and WebGL rendering
  const ensureAppAttr = (attrName, attrValue) => {
    const re = new RegExp(`(<application\\b[^>]*?)${attrName}="[^"]*"`);
    if (re.test(manifest)) {
      manifest = manifest.replace(re, `$1${attrName}="${attrValue}"`);
    } else {
      manifest = manifest.replace('<application', `<application\n        ${attrName}="${attrValue}"`);
    }
  };

  ensureAppAttr('android:supportsRtl', 'true');
  ensureAppAttr('android:hardwareAccelerated', 'true');
  ensureAppAttr('android:usesCleartextTraffic', 'true');
  ensureAppAttr('android:largeHeap', 'true');
  ensureAppAttr('android:icon', '@mipmap/ic_launcher');
  ensureAppAttr('android:roundIcon', '@mipmap/ic_launcher_round');

  // Ensure default notification icon and accent color metadata inside <application>
  if (!manifest.includes('ic_stat_geosurvey')) {
    manifest = manifest.replace(
      '</application>',
      `        <meta-data\n            android:name="com.google.firebase.messaging.default_notification_icon"\n            android:resource="@drawable/ic_stat_geosurvey" />\n        <meta-data\n            android:name="com.google.firebase.messaging.default_notification_color"\n            android:resource="@color/colorAccent" />\n    </application>`
    );
  }

  // Ensure MainActivity handles orientation/screen changes without reloading CesiumJS WebGL context
  if (manifest.includes('android:name=".MainActivity"') && !manifest.includes('android:windowSoftInputMode')) {
    manifest = manifest.replace(
      'android:name=".MainActivity"',
      'android:name=".MainActivity"\n            android:windowSoftInputMode="adjustResize"'
    );
  }

  fs.writeFileSync(manifestPath, manifest, 'utf8');
  console.log('Updated AndroidManifest.xml (RTL, WebGL ES 2+, icons, permissions, largeHeap)');
}

// 2b. Set dark brand theme colors for Android status bar, navigation bar & notification accent
const colorsDir = path.join(androidRoot, 'app', 'src', 'main', 'res', 'values');
fs.mkdirSync(colorsDir, { recursive: true });
fs.writeFileSync(
  path.join(colorsDir, 'colors.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="colorPrimary">#0B0F15</color>
    <color name="colorPrimaryDark">#090C10</color>
    <color name="colorAccent">#06B6D4</color>
</resources>
`,
  'utf8'
);

// 3. Configure android/app/build.gradle (versioning + environment-driven release signing)
const appGradlePath = path.join(androidRoot, 'app', 'build.gradle');
if (fs.existsSync(appGradlePath)) {
  let gradle = fs.readFileSync(appGradlePath, 'utf8');

  gradle = gradle.replace(/applicationId\s+"[^"]+"/, `applicationId "${appId}"`);
  gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${versionCode}`);
  gradle = gradle.replace(/versionName\s+"[^"]+"/, `versionName "${versionName}"`);

  // Inject signingConfigs.release if secrets are available via env (never hardcode secrets)
  if (enableReleaseSigning && !gradle.includes('signingConfigs {')) {
    // First attach signingConfig inside buildTypes.release (before adding signingConfigs.release)
    gradle = gradle.replace(
      /(buildTypes\s*\{[\s\S]*?release\s*\{)([^}]*)(\})/,
      (full, open, body, close) => {
        if (body.includes('signingConfig')) return full;
        return `${open}${body}            if (System.getenv("ANDROID_KEYSTORE_PATH")) {\n                signingConfig signingConfigs.release\n            }\n        ${close}`;
      }
    );

    const signingBlock = `    signingConfigs {
        release {
            def keystorePath = System.getenv("ANDROID_KEYSTORE_PATH")
            if (keystorePath && file(keystorePath).exists()) {
                storeFile file(keystorePath)
                storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias System.getenv("ANDROID_KEY_ALIAS")
                keyPassword System.getenv("ANDROID_KEY_PASSWORD")
            }
        }
    }
`;
    gradle = gradle.replace(/(\n\s*buildTypes\s*\{)/, `\n${signingBlock}$1`);
  }

  fs.writeFileSync(appGradlePath, gradle, 'utf8');
  console.log(
    `Updated app/build.gradle (appId=${appId}, version=${versionName} (${versionCode}), signing=${enableReleaseSigning})`
  );
}

// 4. Localize strings.xml (English + Arabic)
const valuesDir = path.join(androidRoot, 'app', 'src', 'main', 'res', 'values');
const valuesArDir = path.join(androidRoot, 'app', 'src', 'main', 'res', 'values-ar');
const stringsXmlPath = path.join(valuesDir, 'strings.xml');

if (fs.existsSync(stringsXmlPath)) {
  let stringsXml = fs.readFileSync(stringsXmlPath, 'utf8');
  stringsXml = stringsXml.replace(
    /<string name="app_name">[^<]*<\/string>/,
    `<string name="app_name">${appName}</string>`
  );
  stringsXml = stringsXml.replace(
    /<string name="title_activity_main">[^<]*<\/string>/,
    `<string name="title_activity_main">${appName}</string>`
  );
  fs.writeFileSync(stringsXmlPath, stringsXml, 'utf8');
}

fs.mkdirSync(valuesArDir, { recursive: true });
fs.writeFileSync(
  path.join(valuesArDir, 'strings.xml'),
  `<?xml version='1.0' encoding='utf-8'?>
<resources>
    <string name="app_name">جيو سيرفي</string>
    <string name="title_activity_main">جيو سيرفي</string>
    <string name="package_name">${appId}</string>
    <string name="custom_url_scheme">${appId}</string>
</resources>
`,
  'utf8'
);

// 5. Avoid white startup flash in WebView by matching GeoSurvey dark background (#090C10)
const mainActivityPath = path.join(
  androidRoot,
  'app',
  'src',
  'main',
  'java',
  ...appId.split('.'),
  'MainActivity.java'
);
if (fs.existsSync(mainActivityPath)) {
  let java = fs.readFileSync(mainActivityPath, 'utf8');
  if (!java.includes('setBackgroundColor') && /public\s+class\s+MainActivity\s+extends\s+BridgeActivity\s*\{\s*\}/.test(java)) {
    java = java.replace(
      'import com.getcapacitor.BridgeActivity;',
      `import android.graphics.Color;\nimport android.os.Bundle;\nimport android.webkit.WebSettings;\nimport com.getcapacitor.BridgeActivity;`
    );
    java = java.replace(
      /public\s+class\s+MainActivity\s+extends\s+BridgeActivity\s*\{\s*\}/,
      `public class MainActivity extends BridgeActivity {\n    @Override\n    public void onCreate(Bundle savedInstanceState) {\n        super.onCreate(savedInstanceState);\n        if (getBridge() != null && getBridge().getWebView() != null) {\n            getBridge().getWebView().setBackgroundColor(Color.parseColor("#090C10"));\n            WebSettings settings = getBridge().getWebView().getSettings();\n            settings.setDomStorageEnabled(true);\n            settings.setDatabaseEnabled(true);\n            settings.setMediaPlaybackRequiresUserGesture(false);\n        }\n    }\n}`
    );
    fs.writeFileSync(mainActivityPath, java, 'utf8');
    console.log('Patched MainActivity.java for dark WebView startup and DOM storage');
  }
}

console.log('Android configuration completed successfully.');
