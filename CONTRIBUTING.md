# إرشادات المساهمة / Contributing to GeoSurvey

شكراً لمساهمتك في تطوير **GeoSurvey**!

## خطوات المساهمة
1. اعمل Fork للمستودع وأنشئ فرعاً جديداً (`git checkout -b feature/my-feature`).
2. نفّذ التعديلات مع الالتزام بدعم اللغة العربية واتجاه RTL (`dir="rtl"`) والخصائص المنطقية (`start`/`end`).
3. تأكد من عدم إضافة أي مفاتيح API أو ملفات Keystore أو أسرار داخل الكود.
4. شغّل الفحص والبناء قبل الإرسال:
   ```bash
   npm run lint
   npm run build
   ```
5. ارفع الفرع وافتح Pull Request مع توضيح التغييرات.

## اختبار سير عمل Android
عند فتح Pull Request على `main` أو `master`، يعمل سير العمل `.github/workflows/android.yml` تلقائياً لبناء نسخة **Debug APK** والتحقق من سلامة المشروع.
