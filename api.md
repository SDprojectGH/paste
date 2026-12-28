# راهنمای استفاده از API کلیپ‌بورد (Liquid Glass)

با استفاده از یک آدرس واحد (`api.php`) می‌توانید هم آخرین متن کلیپ‌بورد را **دریافت** کنید و هم متن جدید را **ذخیره (Paste)** کرده یا تاریخچه را مدیریت کنید.

---

## آدرس Endpoint

بسته به محل آپلود پروژه روی هاست یا سرور:

- **در زیرپوشه `paste` (هاست PHP):**
  `https://example.com/paste/api.php`
- **در ریشه دامنه (هاست PHP):**
  `https://example.com/api.php`
- **روی سرور Node.js / Express:**
  `/api.php`، `/paste/api.php`، `/api` یا `/paste/api`

> این API از همان فایل ذخیره‌سازی `data.json` استفاده می‌کند که `fetch.php` و `save.php` استفاده می‌کنند؛ بنابراین هر متنی که از طریق API ثبت یا دریافت شود، بلافاصله با رابط وب همگام است.

---

## ۱. دریافت متن (`GET`)

> درخواست `GET` فقط برای **خواندن** است. اگر پارامتر `?text=...` با `GET` ارسال شود یا از متدهایی مثل `PUT` استفاده کنید، پاسخ `405` برگردانده می‌شود.

### دریافت به‌صورت JSON (پیش‌فرض)

آخرین متن ذخیره شده به همراه تاریخچه (حداکثر ۳۰ مورد) برگردانده می‌شود.

```bash
curl "https://example.com/paste/api.php"
```

پاسخ نمونه:

```json
{
  "success": true,
  "latest": {
    "text": "متن فعلی کلیپ‌بورد",
    "time": "2026-12-25T03:05:12+00:00"
  },
  "history": [
    {
      "text": "متن قبلی",
      "time": "2026-12-25T03:00:00+00:00"
    }
  ]
}
```

### دریافت به‌صورت متن خام (`text/plain`)

اگر فقط خود متن را نیاز دارید، می‌توانید یکی از روش‌های زیر را به کار ببرید:

- افزودن `?format=text` (یا `format=txt` / `format=plain`)
- افزودن `?raw=1` (یا `?raw=true`)
- ارسال هدر `Accept: text/plain`

```bash
curl "https://example.com/paste/api.php?format=text"
```

یا با هدر `Accept`:

```bash
curl -H "Accept: text/plain" "https://example.com/paste/api.php"
```

پاسخ نمونه:

```text
متن فعلی کلیپ‌بورد
```

---

## ۲. ذخیره / Paste متن (فقط با متد `POST`)

برای امنیت بیشتر و جلوگیری از ثبت شدن متن در آدرس مرورگر یا درخواست‌های ناخواسته، ارسال و جایگزینی متن **فقط از طریق متد `POST`** انجام می‌شود.

### الف) ارسال به‌صورت JSON (`POST`)

```bash
curl -X POST "https://example.com/paste/api.php" \
  -H "Content-Type: application/json" \
  -d '{"text": "سلام دنیا!"}'
```

حتی بدون هدر `Content-Type` نیز کار می‌کند:

```bash
curl -X POST "https://example.com/paste/api.php" \
  -d '{"text": "سلام دنیا!"}'
```

قابلیت‌های ویژه برای **متن‌های بلند و JSON**:
- سقف حجم درخواست تا **۱۰ مگابایت** افزایش یافته است.
- خط جدید (`\n` / `\r\n`)، تب (`\t`) و کاراکترهای کنترل داخل JSONهای چندخطی به‌صورت خودکار اصلاح و بدون خطا ذخیره می‌شوند.
- اگر مقدار `text` یک شیء یا آرایه JSON باشد (مثلاً `{"text": {"title": "گزارش", "items": [1, 2]}}`)، به‌صورت JSON مرتب‌شده ذخیره می‌شود.
- اگر کل بدنه یک JSON دلخواه بدون کلید `text` و `action` باشد (مثلاً `{"title": "مطلب", "body": "متن بلند..."}`)، کل همان JSON به‌صورت خوانا در کلیپ‌بورد قرار می‌گیرد.

### ب) ارسال به‌صورت متن خام (`text/plain`)

```bash
curl -X POST "https://example.com/paste/api.php" \
  -H "Content-Type: text/plain" \
  -d "سلام دنیا!"
```

بدون هدر `Content-Type`:

```bash
curl -X POST "https://example.com/paste/api.php" \
  -d "سلام دنیا!"
```

با دریافت پاسخ به‌صورت متن خام:

```bash
curl -X POST "https://example.com/paste/api.php?format=text" \
  -H "Content-Type: text/plain" \
  -d "سلام دنیا!"
```

### ج) ارسال به‌صورت فرم یا پارامتر آدرس (`POST`)

```bash
curl -X POST "https://example.com/paste/api.php" \
  -d "text=سلام دنیا!"
```

یا قرار دادن `text` در خود آدرس هنگام `POST` (وقتی بدنه خالی است):

```bash
curl -X POST "https://example.com/paste/api.php?text=سلام_دنیا"
```

### پاسخ موفق ذخیره

```json
{
  "success": true,
  "latest": {
    "text": "سلام دنیا!",
    "time": "2026-12-25T03:06:00+00:00"
  },
  "history": [
    {
      "text": "متن قبلی",
      "time": "2026-12-25T03:05:12+00:00"
    }
  ]
}
```

> اگر متن ارسال‌شده دقیقاً برابر آخرین متن ذخیره‌شده باشد، تاریخچه تکراری ایجاد نمی‌شود و پیام تأیید با `success: true` برمی‌گردد.

---

## ۳. مدیریت تاریخچه (`POST`)

### پاک کردن کل تاریخچه (`clear_history`)

```bash
curl -X POST "https://example.com/paste/api.php" \
  -H "Content-Type: application/json" \
  -d '{"action": "clear_history"}'
```

### حذف یک آیتم مشخص از تاریخچه (`delete_item`)

مقدار `time` را دقیقاً برابر مقدار `time` همان آیتم در آرایه `history` ارسال کنید:

```bash
curl -X POST "https://example.com/paste/api.php" \
  -H "Content-Type: application/json" \
  -d '{"action": "delete_item", "time": "2026-12-25T03:00:00+00:00"}'
```

---

## ۴. مثال‌های کاربردی

### JavaScript (`fetch`)

```javascript
const API_URL = 'https://example.com/paste/api.php';

// دریافت آخرین متن (JSON)
async function getClipboard() {
  const res = await fetch(API_URL, { cache: 'no-store' });
  const data = await res.json();
  return data.latest.text;
}

// دریافت فقط متن خام
async function getClipboardText() {
  const res = await fetch(`${API_URL}?format=text`, { cache: 'no-store' });
  return await res.text();
}

// ذخیره متن جدید با POST
async function pasteClipboard(text) {
  const res = await fetch(API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text })
  });
  return await res.json();
}
```

### Python (`requests`)

```python
import requests

API_URL = "https://example.com/paste/api.php"

# دریافت متن خام
text = requests.get(f"{API_URL}?format=text").text
print(text)

# ارسال متن جدید با POST
res = requests.post(API_URL, json={"text": "متن ارسالی از پایتون"})
print(res.json())
```

### Windows PowerShell

```powershell
# دریافت متن خام
Invoke-RestMethod "https://example.com/paste/api.php?format=text"

# ارسال متن جدید با POST (JSON)
$body = @{ text = "سلام از پاورشل" } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri "https://example.com/paste/api.php" -ContentType "application/json; charset=utf-8" -Body $body
```

### میانبرهای آیفون (iOS Shortcuts) — ارسال متن بلند و JSON

- **برای گرفتن متن:**
  - اکشن: `Get Contents of URL`
  - Method: `GET`
  - URL: `https://example.com/paste/api.php?format=text`
  - خروجی مستقیماً متن خام است و می‌توانید آن را به اکشن `Copy to Clipboard` بدهید.
- **روش ۱ (بهترین روش برای متن‌های بلند و چندخطی با JSON):**
  - اکشن: `Get Contents of URL`
  - Method: `POST`
  - URL: `https://example.com/paste/api.php`
  - Header: `Content-Type: application/json`
  - Request Body: `JSON`
  - Add new field → نوع `Text` → کلید: `text` → مقدار: `Clipboard` (یا هر متن بلند / متغیر دلخواه)
  - *نکته:* حتی اگر داخل یک متغیر `Text` به‌صورت دستی `{"text": "..."}` بسازید و متن شما چندخطی باشد، API کاراکترهای خط جدید را به‌صورت امن مدیریت می‌کند.
- **روش ۲ (ارسال کل یک JSON دلخواه یا Dictionary):**
  - Method: `POST`
  - Header: `Content-Type: application/json`
  - Request Body: `JSON` (با فیلدهای دلخواه خودتان، یا `File` شامل متن JSON)
  - کل JSON به‌صورت مرتب‌شده روی سایت قرار می‌گیرد.
- **روش ۳ (ساده‌ترین روش برای متن خام خیلی بلند):**
  - Method: `POST`
  - Header: `Content-Type: text/plain; charset=utf-8`
  - Request Body: `File` → متغیر متن یا `Clipboard`

---

## ۵. کدهای وضعیت HTTP

| کد | معنی |
| --- | --- |
| `200` | درخواست با موفقیت انجام شد |
| `400` | بدنه نامعتبر، JSON خراب، متن خالی، نوع داده اشتباه یا `action` ناشناخته |
| `405` | متد غیرمجاز (فقط `GET` برای دریافت و `POST` برای ارسال/ویرایش مجاز است) |
| `413` | حجم درخواست بیش از حد مجاز (حداکثر ۱۰ مگابایت) |
| `500` | خطا در باز کردن، قفل کردن یا نوشتن فایل `data.json` (مجوز نوشتن پوشه را بررسی کنید) |

---

## ۶. نکات استقرار، امنیت و رفع اشکال

- برای آپلود روی هاست PHP، محتویات پوشه `dist` را (شامل `api.php` جدید و فایل مخفی `.htaccess`) جایگزین کنید.
- در فایل `.htaccess` دسترسی مستقیم وب به `data.json` مسدود شده است و خواندن/نوشتن هم‌زمان از طریق قفل فایل (`flock`) مدیریت می‌شود.
- مسیرهای `api.php` و `data.json` توسط Service Worker کش نمی‌شوند تا همیشه آخرین داده از سرور دریافت شود.
- اگر پس از ثبت متن از طریق API در صفحه سایت تغییری ندیدید، مطمئن شوید گزینه **Auto-Sync Devices** در منوی کناری روشن است؛ همگام‌سازی خودکار هنگام مخفی شدن تب متوقف می‌شود و به محض بازگشت به تب، بلافاصله آخرین متن را دریافت می‌کند.
- هنگام قطع موقت اینترنت یا ری‌استارت سرور، برنامه به‌آرامی دوباره تلاش می‌کند و در صورت ادامه مشکل، پیام هشدار را فقط یک‌بار نمایش می‌دهد.
- اگر خطای `500` (`Failed to open data.json for writing`) گرفتید، مجوز نوشتن (Permission) پوشه `paste` روی هاست را بررسی کنید.
- این API مانند `fetch.php` و `save.php` **بدون احراز هویت (عمومی)** است؛ بنابراین از ارسال رمز عبور یا اطلاعات محرمانه در آن خودداری کنید.

