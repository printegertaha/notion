# ☁️ Cloudinary — الدليل الشخصي المرجعي (Next.js + Better-Auth)

> **🧠 الخريطة الذهنية والمفاهيم الثابتة (اقرأها في 15 ثانية لترجع في الـ Peak)**
>
> - **تشبيه المخزن:** المتصفح (الفرونت) = **العميل** | سيرفرك (Next.js) = **المدير** | Cloudinary = **المخزن وعماله**.
> - **يعني إيه توقيع (Signature)؟** مش تشفير للملف؛ ده **ختم رقمي (`SHA-1`)** بيولّده سيرفرك باستخدام مفتاحك السري `API_SECRET` على ورقة تعليمات (`paramsToSign`) عشان يثبت لـ Cloudinary إن الطلب سليم ومحدش عدّل فيه.
> - **حدود التوقيع:** هو **"تصريح إيداع" (Upload)** فقط لمدة **ساعة واحدة** من وقت الـ `timestamp` (ولا يسمح بالحذف أو استعراض المجلد أو التعديل المفتوح).
> - **قاعدة الباقات المجانية (Offloading):** ارمي الفحص والضغط على Cloudinary (`allowed_formats`, `transformation`) وخلي سيرفرك يختم الورق بس عشان متستهلكش رامات أو باندويث السيرفر.
> - **مرجع المحادثة:** https://share.gemini.google/JiKqnKgG2ZpP

---

<details>
<summary><h3>🛡️ 1. إعدادات الأمان وحدود الباقة المجانية (Security & Limits)</h3></summary>

عند إنشاء أي حساب جديد في صفحة `Settings > Security` اضبط التالي فوراً:

- **Strict transformations:** اجعلها `Enabled` (تمنع أي شخص من تغيير المقاسات في الرابط واستنزاف الباقة؛ لا يعمل بعدها إلا Named Transformations أو Signed URLs).
- **Strict video transformations:** اجعلها `Enabled` لو مشروعك فيه فيديوهات.
- **Allowed strict referral domains:** اتركه **فارغاً** (لأن `Referer` سهل تزويره).
- **Restricted image types:**
  - ضع علامة (✓) أمام **`Fetched URL`** فوراً (لمنع استغلال حسابك في سحب صور من مواقع خارجية).
  - اترك **`Uploaded`** **بدون علامة** (عشان الصور المرفوعة تتعرض بروابط عادية).
  - اترك **`Resource list`** و **`Sprite`** محددين (لمنع استعراض قائمة ملفاتك).
- **Restricted video types:** ضع علامة (✓) أمام **`Fetch`**.
- **Unsigned actions allowed:** أزل العلامة عن `Auto chaptering` و `Auto transcription` لو مش بتستخدمهم.
- **Allowed Admin API IP addresses:** اتركه **فارغاً** مع الاستضافات السحابية (زي Vercel) لأن الـ IP متغير.
- **PDF and ZIP files delivery:** اتركه معطّلاً إلا لو مشروعك بيستضيف ملفات PDF/ZIP.
- **Temporary Cloudinary support access:** اتركه معطّلاً.

**أهم حدود الباقة المجانية (Usage Limits):**

- أقصى حجم للصورة: `10 MB` | أقصى أبعاد: `25 MP`.
- أقصى حجم للفيديو: `100 MB`.
- طلبات Upload API: غير محدودة (`Unlimited`) | طلبات Admin API: `500` طلب/ساعة.
- الرصيد الشهري: `25 Credit` (تُقسم بين التحويلات والتخزين والباندويث).

</details>

---

<details>
<summary><h3>🔀 2. طرق رفع الملفات لـ Cloudinary (الـ 3 مسارات والسيناريوهات)</h3></summary>

<details>
<summary><strong>1️⃣ المسار الأول: المستخدم ← الباك إند (السيرفر) ← Cloudinary</strong></summary>

- **الفكرة:** الملف نفسه يخرج من المتصفح لسيرفرك أولاً، ثم سيرفرك يرفعه لـ Cloudinary بـ `API_SECRET`.
- **ليه بنستبعده في أغلب المشاريع؟**
  - استهلاك مضاعف للباندويث والرامات وبطء على المستخدم (الملف يترفع مرتين).
  - قيود الاستضافة السحابية (زي حد `4.5 MB` للطلب الواحد في دوال Vercel).
- **القاعدة الذهبية — إمتى "لازم" السيرفر يتدخل ويستلم الملف؟**
  فقط عندما يحتاج سيرفرك **قراءة أو تعديل بايتات الملف نفسه** قبل اعتماده:
  1. **التحقق بصورة البطاقة الشخصية:** قراءة البيانات بـ OCR ومطابقة الوجه، ثم مسح الصورة من الرامات فوراً (أو حفظها كـ `authenticated` مقفول).
  2. **فحص إيصالات الدفع (إنستاباي / فودافون كاش):** قراءة رقم العملية والمبلغ بـ OCR والتأكد من عدم تكرارها قبل شحن الرصيد.
  3. **فحص الفيروسات (Antivirus):** للملفات الحساسة والمستندات (مثل PDF) قبل دخولها حسابك.
  4. **التشفير الخاص (Zero-Knowledge):** تشفير الملفات السرية بمفتاح خاص عندك قبل رفعها حتى لا تُقرأ داخل Cloudinary.
  5. **البصمة الخفية لمكافحة التسريب (Forensic Watermarking):** زرع `user_id` خفي داخل بيكسلات الصور أو هيكل ملفات الـ PDF أو إطارات الفيديو لتتبع مصدر التسريب.
  6. **صور البروفايل الصغيرة جداً (Avatars):** أقل من 1 ميجا لو عايز تقصها وترفع الجديدة وتحذف القديمة في خطوة واحدة.
- **حاجات متوهمش نفسك إنها محتاجة السيرفر (تتعمل بدونه عادي):**
  - **منصة زي Netflix وتشفير الفيديوهات:** ممنوع تعدي الفيديو على سيرفرك؛ بترفع مباشر بتوقيع، وCloudinary بتحوّله لبث مشفر (`HLS/DASH` + `DRM`).
  - **مسح بيانات الصورة (EXIF: الموقع والكاميرا):** يتعمل في الفرونت بـ `<canvas>` أو إجبارياً في Cloudinary عبر `Incoming Transformations`.
  - **إضافة لوجو الموقع (Watermark):** يتعمل كطبقة Overlay في Cloudinary أو `<canvas>`.
  - **منع تكرار نفس الصورة (Deduplication):** المتصفح يحسب بصمة الملف (`SHA-256`) بـ `crypto.subtle.digest` ويبعت البصمة النصية بس للسيرفر يشيك هل اترفعت قبل كده ولا لأ.

</details>

<details>
<summary><strong>2️⃣ المسار الثاني (أ): الرفع المباشر بدون توقيع السيرفر (Unsigned Direct Upload)</strong></summary>

- **الفكرة:** المتصفح يرفع لـ Cloudinary مباشرة عبر `Upload Preset` عام بدون أي تدخل من الباك إند.
- **العيوب والمخاطر:** اسم الـ `preset` والـ `cloud_name` مكشوفين في المتصفح؛ أي شخص يقدر يضرب حسابك سبام ويخلص الباقة في دقائق.
- **إمتى نستخدمه؟** فقط أثناء التجربة السريعة (Prototyping) أو في لوحة تحكم داخلية مغلقة ليك لوحدك.

```javascript
const formData = new FormData();
formData.append("file", image);
formData.append("upload_preset", "your_preset_name"); // الاسم الذي أنشأته في Cloudinary

const res = await fetch(
  "[https://api.cloudinary.com/v1_1/](https://api.cloudinary.com/v1_1/)<YOUR_CLOUD_NAME>/image/upload",
  { method: "POST", body: formData },
);

const data = await res.json();
const urlImage = data.secure_url;
```

</details>

<details>
<summary><strong>3️⃣ المسار الثاني (ب): الرفع المباشر بتوقيع السيرفر (Signed Direct Upload) ⭐ [المعتمد في مشاريعي]</strong></summary>

أفضل وأأمن معيار لمشاريع البث العام (صور منتجات، بوستات، فيديوهات): صفر ضغط على سيرفرك + أمان كامل لحسابك.

<details>
<summary>📖 رحلة رفع الصورة في 4 مراحل (تشبيه المدير وعمال المخزن)</summary>

1. **المرحلة الأولى — طلب الإذن من "المدير" (الباك إند):**
   - المستخدم يختار الصورة (وتظل في جهازه ولا تذهب للسيرفر).
   - الفرونت إند يروح للباك إند (`/api/cloudinary/sign`) فاضي الإيدين ومعاه حاجتين بس:
     - **بطاقته الشخصية (`Session Cookie`):** تُرسل تلقائياً ليتعرف السيرفر على هويته.
     - **نوع الرفع فقط:** مثل `{ category: "post" }` (بيطلب تصريح إيداع في مخزن البوستات لمدة ساعة).
2. **المرحلة الثانية — تجهيز "تصريح الإيداع" وختمه (في الباك إند):**
   - **بوابة التحقق (Better-Auth):** فحص الجلسة؛ لو مش مسجل دخول يُرفض فوراً (`401`).
   - **ورقة التعليمات (`paramsToSign`):**
     - `timestamp` **(إجباري):** وقت البداية **بالثواني** (`Math.floor(Date.now() / 1000)` — وليس بالمللي ثانية!). الأفضل يحسبه السيرفر لمنع فرق التوقيت، ومنه يبدأ عداد **الساعة الواحدة**.
     - `folder` **(اختياري ومهم):** السيرفر يترجم `"post"` إلى المسار الحقيقي `"sawa/posts"` من القاموس.
     - **تعليمات عمال المخزن (اختياري):** `allowed_formats`، `tags`، `transformation`.
   - **الختم بالشمع الأحمر (`signature`):** السيرفر يخلط `paramsToSign` مع `API_SECRET` في خوارزمية `SHA-1` ليخرج كود التوقيع.
   - **تسليم الظرف:** الباك إند يرجّع للفرونت إند الختم + نفس التعليمات المختومة بالملّي + `apiKey` و `cloudName`.
3. **المرحلة الثالثة — التسليم المباشر لـ "أمن وعمال المخزن" (Cloudinary):**
   - الفرونت إند يجهز الطرد (`FormData`) فيه الصورة + التوقيع + **كل التعليمات التي جاءت من الباك إند حرفياً بدون زيادة أو نقصان**.
   - **قاعدة التطابق الذهبية:** أي إعداد في `FormData` (غير `file`, `api_key`, `signature`) **إجباري** يكون متوقّع عليه في `paramsToSign`؛ أي تعديل أو زيادة أو نقصان = رفض فوري (`Invalid Signature`).
   - Cloudinary يعيد حساب التوقيع عنده؛ لو طابق ولم تمر ساعة، يفتح البوابة وينفذ التعليمات (فحص الصيغة، الضغط، الـ Tags، الحفظ).
4. **المرحلة الرابعة — استلام الوصل والحفظ في قاعدة البيانات:**
   - Cloudinary يرجّع للفرونت إند:
     - `secure_url`: رابط الصورة للعرض.
     - `public_id`: الرقم التعريفي في المخزن (**مهم جداً تحفظه في الداتابيز عشان تقدر تمسح الصورة بعدين**).
   - الفرونت إند يبعت نص البوست + `secure_url` + `public_id` للباك إند للحفظ في قاعدة البيانات.

</details>

<details>
<summary>⚙️ خطوة التثبيت + كود الباك إند الكامل (Next.js + Better-Auth)</summary>

1. تثبيت مكتبة Cloudinary (تُستخدم في السيرفر فقط):

```bash
npm install cloudinary
```

2. إنشاء ملف `app/api/cloudinary/sign/route.js`:

```javascript
import { v2 as cloudinary } from "cloudinary";
import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth"; // مسار ملف إعدادات better-auth

cloudinary.config({
  cloud_name: process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME,
  api_key: process.env.NEXT_PUBLIC_CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET, // سري في السيرفر فقط
});

// قاموس المجلدات المسموحة (السيرفر هو المتحكم في المسار الحقيقي)
const ALLOWED_CATEGORIES = {
  post: "sawa/posts",
  product: "sawa/products",
  avatar: "sawa/avatars",
};

export async function POST(request) {
  try {
    // 1. التحقق من الجلسة في Better-Auth
    const session = await auth.api.getSession({
      headers: await headers(),
    });

    if (!session || !session.user) {
      return NextResponse.json(
        { error: "يجب تسجيل الدخول أولاً لرفع الملفات" },
        { status: 401 },
      );
    }

    // 2. قراءة نوع الرفع فقط من الفرونت إند (مثل: { category: "post" })
    const body = await request.json().catch(() => ({}));
    const category = ALLOWED_CATEGORIES[body.category] ? body.category : "post";
    const folder = ALLOWED_CATEGORIES[category];

    // 3. حساب التوقيت الحالي بالثواني على السيرفر
    const timestamp = Math.floor(Date.now() / 1000);

    // 4. ورقة التعليمات المختومة (الشغل المجاني على Cloudinary)
    const paramsToSign = {
      timestamp,
      folder,
      allowed_formats: "jpg,jpeg,png,webp",
      tags: `user_${session.user.id},${category}`,
      transformation: "c_limit,w_1200,q_auto,f_auto",
    };

    // 5. توليد التوقيع الرقمي (SHA-1)
    const signature = cloudinary.utils.api_sign_request(
      paramsToSign,
      process.env.CLOUDINARY_API_SECRET,
    );

    // 6. إرجاع التوقيع ونفس القيم المختومة بالملّي للفرونت إند
    return NextResponse.json({
      signature,
      timestamp,
      folder,
      allowed_formats: paramsToSign.allowed_formats,
      tags: paramsToSign.tags,
      transformation: paramsToSign.transformation,
      apiKey: process.env.NEXT_PUBLIC_CLOUDINARY_API_KEY,
      cloudName: process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME,
    });
  } catch (error) {
    console.error("Cloudinary Sign Error:", error);
    return NextResponse.json(
      { error: "حدث خطأ أثناء تجهيز تصريح الرفع" },
      { status: 500 },
    );
  }
}
```

</details>

<details>
<summary>💻 كود الفرونت إند الكامل (الرفع المباشر بالتوقيع)</summary>

```javascript
export async function uploadSignedImage(file, category = "post") {
  // 1. طلب التوقيع والتعليمات المختومة من الباك إند
  const signRes = await fetch("/api/cloudinary/sign", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ category }),
  });

  if (!signRes.ok) {
    const err = await signRes.json().catch(() => ({}));
    throw new Error(err.error || "فشل الحصول على تصريح الرفع");
  }

  const {
    signature,
    timestamp,
    folder,
    allowed_formats,
    tags,
    transformation,
    apiKey,
    cloudName,
  } = await signRes.json();

  // 2. تجهيز الطرد (نفس القيم المختومة حرفياً + الصورة + المفتاح + التوقيع)
  const formData = new FormData();
  formData.append("file", file);
  formData.append("api_key", apiKey);
  formData.append("signature", signature);
  formData.append("timestamp", timestamp);
  formData.append("folder", folder);
  formData.append("allowed_formats", allowed_formats);
  formData.append("tags", tags);
  formData.append("transformation", transformation);

  // 3. الرفع المباشر لـ Cloudinary (بدون upload_preset)
  const uploadRes = await fetch(
    `[https://api.cloudinary.com/v1_1/$](https://api.cloudinary.com/v1_1/$){cloudName}/image/upload`,
    { method: "POST", body: formData },
  );

  const data = await uploadRes.json();

  if (!uploadRes.ok) {
    throw new Error(data.error?.message || "فشل رفع الصورة إلى Cloudinary");
  }

  // 4. إرجاع الرابط والمعرّف للحفظ في قاعدة البيانات
  return {
    url: data.secure_url,
    publicId: data.public_id,
  };
}
```

</details>

<details>
<summary>🎟️ تريكة الحماية المتقدمة: توقيع لمرة واحدة (One-Time Ticket) + Rate Limiting</summary>

بشكل افتراضي، التوقيع يسمح برفع أكثر من صورة في نفس المجلد خلال الساعة طالما نفس الشروط لم تتغير (لأن `file` لا يدخل في معادلة التوقيع). لتحويل التوقيع إلى **تذكرة استخدام لمرة واحدة فقط** (صورة واحدة لكل توقيع):

- أضف في `paramsToSign` بالباك إند (ومررهم في `FormData` بالفرونت):
  - `public_id: crypto.randomUUID()` (اسم إجباري فريد للصورة).
  - `overwrite: false` (منع الاستبدال).
- **النتيجة:** لو حاول المستخدم استغلال التوقيع لرفع صورة ثانية، Cloudinary يرفضها فوراً (`Public ID already exists`)، وبذلك تتحكم بدقة في عدد الصور لكل مستخدم عبر **Rate Limiting** في الباك إند.

</details>

</details>

</details>

---

<details>
<summary><h3>🗑️ 3. كود جاهز لحذف صورة من السيرفر (Server Action)</h3></summary>

> **تذكير:** احتفظ دائماً بـ `public_id` في قاعدة البيانات بجانب `secure_url` حتى تتمكن من حذف الملفات القديمة وتوفير مساحتك.

```javascript
"use server";

import { v2 as cloudinary } from "cloudinary";

// إعدادات كلاوديناري بتتعمل بره الدالة مرة واحدة
// (تأكد إن أسماء المتغيرات مطابقة لملف .env.local عندك)
cloudinary.config({
  cloud_name: process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME,
  api_key: process.env.NEXT_PUBLIC_CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

export default async function deleteImageFromCloudinary(imagePublicId) {
  if (!imagePublicId) return { success: false, error: "المعرف غير موجود" };

  try {
    const result = await cloudinary.uploader.destroy(imagePublicId);

    if (result.result === "ok") {
      return { success: true, message: "تم الحذف بنجاح" };
    } else {
      return { success: false, error: result.result }; // لو مالقاش الصورة مثلاً هيرجع not found
    }
  } catch (error) {
    console.error("خطأ سيرفر في الحذف:", error);
    return { success: false, error: error.message };
  }
}
```

</details>

---

<details>
<summary><h3>🎨 4. تحسين العرض والتعديل على الروابط (Next.js Image & Transformations)</h3></summary>

> **⚠️ تنبيه أمان مهم:** إذا كانت خاصية `Strict transformations` مفعّلة (`Enabled`) في لوحة التحكم، فلن يسمح Cloudinary بتعديل الرابط ديناميكياً (مثل إضافة `e_blur:2000` أو `l_logo` أو `l_text`) إلا إذا أنشأتها كـ **Named Transformation** داخل لوحة التحكم (مثلاً `t_blur_placeholder` أو `t_watermark`) أو استخدمت رابطاً موقّعاً (**Signed URL**).

<details>
<summary>🌫️ عمل Placeholder مبكسل للصورة (Blur)</summary>

```javascript
const blurUrl = originalUrl.replace(
  "/upload/",
  "/upload/e_blur:2000,w_100,q_auto,f_auto/",
);
// هنا غيرنا في مسار الصورة الأصلية وبكدا معانا صورة مبكسلة منها
// حجمها يقارب 1KB تتعرض كـ placeholder على ما الصورة الأصلية تيجي.
```

```jsx
<Image // alt="{imageName}" blurDataURL="{blurUrl}" className="object-cover" fill placeholder="blur" src="{originalUrl}" الصورة المتعدل دي كدا مسارها هتفضل هنا هنباصي/>
```

</details>

<details>
<summary>📱 استلام الصورة بحسب حجم الشاشة (Responsive Sizes)</summary>

```jsx
<Image (الشرط) // alt="{productName}" blurDataURL="{blurUrl}" className="object-cover" fill placeholder="blur" sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw" src="{originalUrl}" الصورة القوسين اللي المقاس عايزينه عرض قوسين نفتح نكتب وبرا وكوما ونكمل يرجع/>
```

- **شرح الكود:**
  - `(max-width: 640px) 100vw`: لو المستخدم داخل من موبايل شاشته أصغر من 640 بكسل، فالكارت واخد الشاشة كلها بالعرض (`100vw`). المتصفح هيطلب نسخة عرضها مناسب للموبايل.
  - `(max-width: 1024px) 50vw`: لو الشاشة تابلت، الكروت جنب بعض (كل كارت واخد نص الشاشة `50vw`). المتصفح هيطلب نسخة أصغر شوية.
  - `33vw`: لو ديسكتوب كبير، الكروت 3 أو 4 جنب بعض، فالكارت واخد تلت الشاشة بس (`33vw`). المتصفح بذكاء هيطلب نسخة مصغرة وموفرة جداً في الحجم والـ Bytes.
- **النتيجة:** لو فتحت الـ `Network` هتلاقي نفس الرابط ونفس الصورة، بس نسخة الديسكتوب مثلاً `30KB` ونسخة الموبايل `80KB` حسب حجم الكارت تلقائياً بدون تدخل من الباك إند.

</details>

<details>
<summary>©️ إضافة علامة مائية (Watermark) على الصور</summary>

```javascript
const imgWithWatermark = secureUrl.replace(
  "/upload/",
  "/upload/l_logo,w_80,g_south_east,o_40/",
);
```

- `l_logo`: كلاوديناري هيعمل طبقة (`Layer`) فوق الصورة الأصلية، ويستخدم الصورة المرفوعة عندك باسم `logo`.
- `w_80`: يصغّر حجم اللوجو المحقون ويخلي عرضه `80` بكسل (أو `w_100` لـ 100 بكسل).
- `g_south_east`: المكان (`Gravity`) — جنوب شرق يعني تحت على اليمين.
- `o_40`: الشفافية (`Opacity`) — بتكتب رقم وكلاوديناري بيحسبها بالنسبة المئوية (`40%`).

</details>

<details>
<summary>✍️ إضافة كتابة (نص) على الصور + مرجع الأوامر والمحاذاة</summary>

```javascript
const displayUrl = secureUrl.replace(
  "/upload/",
  "/upload/l_text:Arial_45_bold:SOLD%20OUT,co_rgb:ffffff,g_center,b_rgb:ef4444,p_20/",
);
```

**1. أماكن النص واللوجو (الأمر المسؤول هو `g_`):**

- `g_south_east`: تحت على اليمين (مناسب لـ Watermarks واللوجو الأساسي لحماية الحقوق).
- `g_south_west`: تحت على الشمال.
- `g_north_east`: فوق على اليمين.
- `g_center`: في المنتصف بالظبط.
- `g_north`: فوق في المنتصف.
- `x_` و `y_`: مثل `x_15,y_15` بتعمل هامش (Margin) بقيمة 15 بكسل.

**2. طريقة كتابة نص — القاعدة الثابتة: `l_text:font_size_style:text`**

- `l_text:`: المفتاح الثابت اللي بيقول لكلاوديناري اعمل طبقة نصية فوق الصورة.
- `font`: اسم الخط (مثل `Arial`).
- `_size`: مقاس النص بالرقم فقط ويُحسب تلقائياً بالبكسل (مثل `_45`).
- `_style`: اختياري (مثل `_bold` أو `_italic`).
- `:text`: الكلام اللي عايز تكتبه.
- **ملحوظات الروابط:**
  - علامة `%` في الروابط تتكتب `%25`.
  - المسافة تتكتب `%20`.

**3. طريقة تنسيق النص:**

- `co_rgb`: تغيير لون النص بـ Hex Code بدون `#` (مثل `co_rgb:ffffff` للأبيض).
- `b_rgb`: لون خلفية ورا النص (مثل `b_rgb:000000` للأسود أو `b_rgb:ef4444` للأحمر).
- `o_50`: الشفافية (`Opacity`) بقيمة 50%.
- `p_20`: مسافة داخلية (`Padding`) حول النص بقيمة 20 بكسل.

</details>

</details>
