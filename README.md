# GeoSurvey — جيو سيرفي

محرك خرائط ومساحة عالمي مستقل ثنائي وثلاثي الأبعاد مبني على **CesiumJS** (ترخيص Apache 2.0) دون أي اعتماد على Cesium ion أو مفاتيح API إلزامية، مع دعم كامل للغة العربية (RTL) واستيراد ملفات الخرائط والمساحة مثل DXF وGPX وCSV/WKT وKML/KMZ وGeoJSON وShapefile وGeoTIFF و3D Tiles.

---

## التقنيات الأساسية

- **CesiumJS** — محرك العرض ثلاثي وثنائي الأبعاد (WGS84 / EPSG:4326 / Columbus 2.5D)
- **React 19 + TypeScript + Vite 8 + Tailwind CSS 4**
- **Capacitor 6** — تغليف التطبيق وبناؤه كتطبيق **Android** أصلي (`API 26` إلى `API 34`)
- **Node.js + Express + proj4 + geotiff + shpjs** — خط معالجة التضاريس Quantized-Mesh 1.0 وتحويل صيغ المساحة

---

## بناء تطبيق Android تلقائياً عبر GitHub Actions

يحتوي المستودع على سير عمل حقيقي وجاهز في `.github/workflows/android.yml` يقوم بالتالي:

1. تثبيت الاعتمادات وفحص الأنواع (`npm run lint`) وبناء حزمة الويب وأصول **CesiumJS** (`npm run build`).
2. تهيئة مشروع **Android Studio / Gradle** عبر **Capacitor 6** تلقائياً.
3. تطبيق إعدادات أندرويد الاحترافية عبر `scripts/configure-android.mjs`:
   - `minSdkVersion = 26` (Android 8.0) و`targetSdkVersion = 34` (Android 14)
   - دعم اللغة العربية واتجاه RTL (`android:supportsRtl="true"` وملف `values-ar/strings.xml`)
   - تفعيل تسريع الرسوميات WebGL (`hardwareAccelerated`, `glEsVersion 0x00020000`, `largeHeap`)
   - أذونات الشبكة والموقع والتخزين (`INTERNET`, `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `READ_EXTERNAL_STORAGE`)
4. تشغيل اختبارات الوحدة (`./gradlew testDebugUnitTest`).
5. بناء ملفات **`APK` (Debug & Release)** وملف **`AAB` (Google Play)** مع حساب بصمات `SHA-256`.
6. رفع الملفات الناتجة كـ **GitHub Artifacts**، وإنشاء **GitHub Release** تلقائياً عند دفع Tag يبدأ بـ `v` (مثل `v1.0.0`).

### تفعيل التوقيع الرقمي لنسخة Release (اختياري)

في حال عدم إضافة أسرار التوقيع، سينجح سير العمل وينتج `app-debug.apk` ونسخة `release-unsigned.apk` و`app-release.aab`.
لتوقيع نسخة الإطلاق رسمياً عبر **GitHub Secrets** (`Settings → Secrets and variables → Actions`):

| اسم السر (Secret) | الوصف |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | محتوى ملف `release.keystore` محوّل إلى Base64 |
| `ANDROID_KEYSTORE_PASSWORD` | كلمة مرور ملف الـ Keystore |
| `ANDROID_KEY_ALIAS` | الاسم المستعار للمفتاح (Alias) |
| `ANDROID_KEY_PASSWORD` | كلمة مرور المفتاح |

لتحويل ملف Keystore إلى Base64 على Linux/macOS:
```bash
base64 -w 0 release.keystore
```

---

## التشغيل والبناء محلياً

### تشغيل تطبيق الويب والخادم
```bash
npm install --legacy-peer-deps
npm run dev
```

### توليد مشروع Android Studio محلياً
```bash
npm run build
npm install --no-save --legacy-peer-deps @capacitor/core@6.2.0 @capacitor/cli@6.2.0 @capacitor/android@6.2.0
npx cap add android
node scripts/configure-android.mjs
npx cap open android
```

---

## ملاحظة حول الخدمات الخلفية على Android

تعمل واجهة GeoSurvey ومحرك العرض CesiumJS وطبقات الخرائط العامة وأدوات الكاميرا والقياس محلياً داخل WebView في Android. أما مسارات المعالجة الخلفية الثقيلة (`/api/osm/buildings`, `/api/geocode`, `/api/datasets/upload`, `/api/terrain/terrarium`) فتتطلب تشغيل خادم Node.js المرفق والاتصال به عند الحاجة.

---

## متطلبات النظام
- Node.js 22+
- JDK 17 (Temurin)
- Android SDK API 34 & Build Tools 34.0.0
- Android 8.0+ (API 26+) لتشغيل التطبيق

## المساهمة والترخيص
راجع ملف [CONTRIBUTING.md](CONTRIBUTING.md) لإرشادات المساهمة. هذا المشروع مرخّص بموجب [ترخيص MIT](LICENSE).
