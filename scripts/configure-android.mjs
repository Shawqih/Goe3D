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
    '<uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="28" />',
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

// 4b. Ensure FileProvider file_paths.xml exposes cache exports/ directory for native Android sharing
const xmlDir = path.join(androidRoot, 'app', 'src', 'main', 'res', 'xml');
const filePathsXml = path.join(xmlDir, 'file_paths.xml');
fs.mkdirSync(xmlDir, { recursive: true });
if (fs.existsSync(filePathsXml)) {
  let pathsContent = fs.readFileSync(filePathsXml, 'utf8');
  if (!pathsContent.includes('path="exports/"')) {
    pathsContent = pathsContent.replace(
      '</paths>',
      '    <cache-path name="geosurvey_exports" path="exports/" />\n</paths>'
    );
    fs.writeFileSync(filePathsXml, pathsContent, 'utf8');
    console.log('Updated res/xml/file_paths.xml with geosurvey_exports cache-path');
  }
} else {
  fs.writeFileSync(
    filePathsXml,
    `<?xml version="1.0" encoding="utf-8"?>
<paths xmlns:android="http://schemas.android.com/apk/res/android">
    <external-path name="my_images" path="." />
    <cache-path name="my_cache_images" path="." />
    <cache-path name="geosurvey_exports" path="exports/" />
</paths>
`,
    'utf8'
  );
  console.log('Created res/xml/file_paths.xml with geosurvey_exports cache-path');
}

// 5. Avoid white startup flash in WebView and install GeoSurveyNativeBridge for real Android file exports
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
  const pkgMatch = java.match(/^\s*package\s+([^;]+);/m);
  const pkgName = pkgMatch ? pkgMatch[1].trim() : appId;
  if (!java.includes('GeoSurveyNativeBridge')) {
    const mainActivityJava = `package ${pkgName};

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.Toast;
import androidx.core.content.FileProvider;
import com.getcapacitor.BridgeActivity;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

public class MainActivity extends BridgeActivity {
    private static final class PendingExport {
        final File tempFile;
        final String filename;
        final String mimeType;

        PendingExport(File tempFile, String filename, String mimeType) {
            this.tempFile = tempFile;
            this.filename = filename;
            this.mimeType = mimeType;
        }
    }

    private final Map<String, PendingExport> pendingExports = new ConcurrentHashMap<>();

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (getBridge() != null && getBridge().getWebView() != null) {
            WebView webView = getBridge().getWebView();
            webView.setBackgroundColor(Color.parseColor("#090C10"));
            WebSettings settings = webView.getSettings();
            settings.setDomStorageEnabled(true);
            settings.setDatabaseEnabled(true);
            settings.setMediaPlaybackRequiresUserGesture(false);
            webView.addJavascriptInterface(new GeoSurveyNativeBridge(), "GeoSurveyNativeBridge");
            webView.setDownloadListener(new DownloadListener() {
                @Override
                public void onDownloadStart(
                    String url,
                    String userAgent,
                    String contentDisposition,
                    String mimeType,
                    long contentLength
                ) {
                    if (url != null && url.startsWith("data:")) {
                        try {
                            int comma = url.indexOf(',');
                            if (comma > 0) {
                                String header = url.substring(5, comma);
                                String resolvedMime = mimeType != null && !mimeType.isEmpty()
                                    ? mimeType
                                    : header.split(";")[0];
                                byte[] bytes = Base64.decode(url.substring(comma + 1), Base64.DEFAULT);
                                String fallbackName = "geosurvey-export-" + System.currentTimeMillis();
                                File temp = writeTempFile(fallbackName, bytes);
                                saveFileToDownloads(temp, fallbackName, resolvedMime);
                                temp.delete();
                            }
                        } catch (Exception ignored) {
                            // Handled explicitly via GeoSurveyNativeBridge
                        }
                    } else if (url != null && (url.startsWith("http://") || url.startsWith("https://"))) {
                        try {
                            Intent viewIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                            startActivity(viewIntent);
                        } catch (Exception ignored) {
                            // No handler available
                        }
                    }
                }
            });
        }
    }

    private String sanitizeFilename(String raw) {
        if (raw == null || raw.trim().isEmpty()) {
            return "geosurvey-export.txt";
        }
        String cleaned = raw.trim().replaceAll("[\\\\\\\\/:*?\\"<>|\\\\u0000-\\\\u001F]", "_");
        if (cleaned.isEmpty()) return "geosurvey-export.txt";
        if (cleaned.length() > 120) {
            int dot = cleaned.lastIndexOf('.');
            if (dot > 0 && dot >= cleaned.length() - 16) {
                String ext = cleaned.substring(dot);
                cleaned = cleaned.substring(0, 120 - ext.length()) + ext;
            } else {
                cleaned = cleaned.substring(0, 120);
            }
        }
        return cleaned;
    }

    private String jsonEscape(String s) {
        if (s == null) return "";
        return s.replace("\\\\", "\\\\\\\\")
            .replace("\\"", "\\\\\\"")
            .replace("\\n", " ")
            .replace("\\r", " ");
    }

    private File getExportsCacheDir() {
        File dir = new File(getCacheDir(), "exports");
        if (!dir.exists()) {
            dir.mkdirs();
        }
        return dir;
    }

    private File writeTempFile(String filename, byte[] bytes) throws Exception {
        File temp = new File(getExportsCacheDir(), UUID.randomUUID().toString() + "_" + sanitizeFilename(filename));
        try (FileOutputStream fos = new FileOutputStream(temp)) {
            fos.write(bytes);
            fos.flush();
        }
        return temp;
    }

    private String saveFileToDownloads(File sourceFile, String safeName, String mimeType) throws Exception {
        String cleanMime = (mimeType == null || mimeType.trim().isEmpty())
            ? "application/octet-stream"
            : mimeType.split(";")[0].trim();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentResolver resolver = getContentResolver();
            ContentValues values = new ContentValues();
            values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
            values.put(MediaStore.Downloads.MIME_TYPE, cleanMime);
            values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/GeoSurvey");
            values.put(MediaStore.Downloads.IS_PENDING, 1);

            Uri itemUri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (itemUri == null) {
                throw new Exception("Unable to create file in Downloads/GeoSurvey");
            }
            try (InputStream in = new FileInputStream(sourceFile);
                 OutputStream out = resolver.openOutputStream(itemUri)) {
                if (out == null) {
                    throw new Exception("Unable to open output stream for Downloads");
                }
                byte[] buf = new byte[16384];
                int len;
                while ((len = in.read(buf)) != -1) {
                    out.write(buf, 0, len);
                }
                out.flush();
            }
            ContentValues doneValues = new ContentValues();
            doneValues.put(MediaStore.Downloads.IS_PENDING, 0);
            resolver.update(itemUri, doneValues, null, null);
            return "Downloads/GeoSurvey/" + safeName;
        } else {
            File downloadsRoot = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
            File targetDir = new File(downloadsRoot, "GeoSurvey");
            if (!targetDir.exists()) {
                targetDir.mkdirs();
            }
            File outFile = new File(targetDir, safeName);
            try (InputStream in = new FileInputStream(sourceFile);
                 OutputStream out = new FileOutputStream(outFile)) {
                byte[] buf = new byte[16384];
                int len;
                while ((len = in.read(buf)) != -1) {
                    out.write(buf, 0, len);
                }
                out.flush();
            }
            MediaScannerConnection.scanFile(
                this,
                new String[]{outFile.getAbsolutePath()},
                new String[]{cleanMime},
                null
            );
            return "Downloads/GeoSurvey/" + safeName;
        }
    }

    private void shareFileViaIntent(File sourceFile, String safeName, String mimeType) throws Exception {
        String cleanMime = (mimeType == null || mimeType.trim().isEmpty())
            ? "application/octet-stream"
            : mimeType.split(";")[0].trim();
        File shareTarget = new File(getExportsCacheDir(), safeName);
        if (!shareTarget.getAbsolutePath().equals(sourceFile.getAbsolutePath())) {
            try (InputStream in = new FileInputStream(sourceFile);
                 OutputStream out = new FileOutputStream(shareTarget)) {
                byte[] buf = new byte[16384];
                int len;
                while ((len = in.read(buf)) != -1) {
                    out.write(buf, 0, len);
                }
                out.flush();
            }
        }
        Uri contentUri = FileProvider.getUriForFile(
            MainActivity.this,
            getPackageName() + ".fileprovider",
            shareTarget
        );
        Intent sendIntent = new Intent(Intent.ACTION_SEND);
        sendIntent.setType(cleanMime);
        sendIntent.putExtra(Intent.EXTRA_STREAM, contentUri);
        sendIntent.putExtra(Intent.EXTRA_TITLE, safeName);
        sendIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        Intent chooser = Intent.createChooser(sendIntent, safeName);
        chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        startActivity(chooser);
    }

    public final class GeoSurveyNativeBridge {
        @JavascriptInterface
        public boolean isAvailable() {
            return true;
        }

        @JavascriptInterface
        public String beginFileSave(String filename, String mimeType) {
            try {
                String token = UUID.randomUUID().toString();
                String safeName = sanitizeFilename(filename);
                File temp = new File(getExportsCacheDir(), "tmp_" + token + "_" + safeName);
                try (FileOutputStream fos = new FileOutputStream(temp, false)) {
                    fos.flush();
                }
                pendingExports.put(token, new PendingExport(temp, safeName, mimeType));
                return token;
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public boolean appendFileChunk(String token, String base64Chunk) {
            PendingExport pending = pendingExports.get(token);
            if (pending == null || base64Chunk == null) return false;
            try {
                byte[] bytes = Base64.decode(base64Chunk, Base64.DEFAULT);
                try (FileOutputStream fos = new FileOutputStream(pending.tempFile, true)) {
                    fos.write(bytes);
                }
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public String commitFileSave(String token, boolean shareInstead) {
            PendingExport pending = pendingExports.remove(token);
            if (pending == null) {
                return "{\\"ok\\":false,\\"error\\":\\"Missing pending export token\\"}";
            }
            try {
                if (shareInstead) {
                    runOnUiThread(() -> {
                        try {
                            shareFileViaIntent(pending.tempFile, pending.filename, pending.mimeType);
                        } catch (Exception e) {
                            Toast.makeText(MainActivity.this, "Share failed: " + e.getMessage(), Toast.LENGTH_LONG).show();
                        } finally {
                            pending.tempFile.delete();
                        }
                    });
                    return "{\\"ok\\":true,\\"mode\\":\\"share\\",\\"path\\":\\"" + jsonEscape(pending.filename) + "\\"}";
                }
                String savedPath = saveFileToDownloads(pending.tempFile, pending.filename, pending.mimeType);
                pending.tempFile.delete();
                runOnUiThread(() -> Toast.makeText(
                    MainActivity.this,
                    "Saved: " + savedPath,
                    Toast.LENGTH_LONG
                ).show());
                return "{\\"ok\\":true,\\"mode\\":\\"save\\",\\"path\\":\\"" + jsonEscape(savedPath) + "\\"}";
            } catch (Exception e) {
                pending.tempFile.delete();
                return "{\\"ok\\":false,\\"error\\":\\"" + jsonEscape(e.getMessage()) + "\\"}";
            }
        }

        @JavascriptInterface
        public void abortFileSave(String token) {
            PendingExport pending = pendingExports.remove(token);
            if (pending != null && pending.tempFile.exists()) {
                pending.tempFile.delete();
            }
        }

        @JavascriptInterface
        public boolean copyText(String text) {
            if (text == null) return false;
            try {
                runOnUiThread(() -> {
                    ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                    if (cm != null) {
                        cm.setPrimaryClip(ClipData.newPlainText("GeoSurvey Export", text));
                    }
                });
                return true;
            } catch (Exception e) {
                return false;
            }
        }
    }
}
`;
    fs.writeFileSync(mainActivityPath, mainActivityJava, 'utf8');
    console.log('Patched MainActivity.java with GeoSurveyNativeBridge (MediaStore Downloads + Share + Clipboard)');
  }
}

console.log('Android configuration completed successfully.');
