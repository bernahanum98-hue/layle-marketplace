# LAYLE SHOP GLOBAL Worker

`src/worker.mjs` API yo‘llari va HTTP chegarasini, `src/auth.mjs` hisob va sessiya amallarini, `migrations/` D1 sxemasini saqlaydi. `MEDIA` — keyingi media oqimi uchun yopiq R2 binding. Joriy vitrinaga tegishli rasm va video fayllar repozitoriy ildizidan xizmat qiladi. Hisob sahifalari Worker originida ochiladi.

## Lokal tekshiruv

Node.js 24 bilan `backend/` ichida bajaring.

```sh
npm ci
npm test
npm run db:local
npm run dev
```

`https://localhost:8787/api/v1/health` Worker javob berayotganini bildiradi. `wrangler.toml` dagi D1 identifikatori lokal test uchun. Email yuboruvchi binding yo‘q konfiguratsiyada login so‘rovi `503` qaytaradi. `npm test` email adapteri, D1 va R2 ni Miniflare orqali mahalliy ishga tushiradi. Tashqi hisob yoki xizmat kerak emas.

## API

| Usul va yo‘l | Jarayon |
| --- | --- |
| GET `/api/v1/health` | Worker javob beradi |
| GET `/auth/sign-in` | Email kiritish sahifasi |
| POST `/api/v1/auth/email/request` | `{"email":"buyer@example.com"}` qabul qiladi va `202` qaytaradi |
| GET `/auth/verify` | Havoladagi tokenni tasdiqlash sahifasi |
| POST `/api/v1/auth/email/verify` | `{"token":"…"}` va so‘rovni boshlagan brauzer cookie’si bilan sessiya yaratadi |
| GET `/api/v1/auth/me` | Faol sessiyadan hisob identifikatori, tasdiqlangan email va rollarni qaytaradi |
| POST `/api/v1/auth/logout` | Joriy sessiyani bekor qiladi |

POST so‘rovlarida `Origin` Worker sozlamasidagi `APP_ORIGIN` bilan teng bo‘lishi shart. Email endpointlari `application/json` va ko‘pi bilan 2048 bayt qabul qiladi. Email manzilida ASCII ishlatiladi, bo‘sh joylar qirqiladi va registr kichraytiriladi. Unicode manzillar va xalqaro domenlar uchun moslik siyosati keyingi bosqichda belgilanadi.

## Staging sinovi

Staging uchun Cloudflare Email Sending tanlandi. Workers Free rejasida Cloudflare hisobida tasdiqlangan manzilga test xati yuborish bepul. Jo‘natuvchi sifatida Cloudflare Email Sending’da ro‘yxatga olingan domenning `signin-staging` manzili ishlatiladi. [Email Sending qo‘llanmasi](https://developers.cloudflare.com/email-service/get-started/send-emails/)

1. LAYLE SHOP Cloudflare hisobida Email Sending domenini ulang va bitta sinov pochta qutisini tasdiqlang. Mavjud DNS pochta yozuvlarini ko‘rib chiqing.
2. `wrangler.staging.example.toml` faylidan Git’ga kiritilmaydigan `wrangler.staging.toml` nusxasini oling. `APP_ORIGIN` ga staging Worker’ning aniq HTTPS manzilini qo‘ying. `STAGING_EMAIL_FROM` va `allowed_sender_addresses` ga bir xil jo‘natuvchini, `STAGING_EMAIL_TO` va `destination_address` ga bir xil tasdiqlangan test manzilini yozing.
3. Staging uchun alohida D1 va yopiq R2 ishlating. D1 identifikatorini konfiguratsiyaga kiriting. R2 uchun ochiq `r2.dev` URL yoki ommaviy domen ishlatmang. Staging uchun mustaqil `AUTH_RATE_KEY` qiymatini Cloudflare Worker siri sifatida kiriting.
4. Staging uchun D1 migratsiyalarini ishlating va Worker’ni `wrangler.staging.toml` konfiguratsiyasi bilan qo‘lda joylashtiring. `/api/v1/health` va `/auth/sign-in` yo‘llarini oching.
5. Sinov manzili bilan havola so‘rang va kelgan xatni so‘rov yuborilgan brauzerda oching. Kirishni tasdiqlang, `/api/v1/auth/me` orqali hisobni tekshiring. Shu havolani qayta oching va rad etilishini tekshiring. Boshqa havolani 15 daqiqadan keyin tekshiring. Oxirida `POST /api/v1/auth/logout` dan so‘ng `/me` uchun `401` qaytishini tasdiqlang.

`npm test` lokal Email Sending simulyatorida xat hosil qiladi va undagi havola bilan sessiya yaratishni tekshiradi. Lokal konfiguratsiya yuborish uchun haqiqiy xizmatga ulanmaydi.

## Ichki email adapteri shartnomasi

`STAGING_EMAIL` ishlatilmagan muhitda `AUTH_EMAIL` nomli Cloudflare Service Binding ichki email Worker’iga ulanishi mumkin. Ilova binding orqali `POST https://auth-email.internal/send` ga JSON yuboradi.

```json
{
  "to": "buyer@example.com",
  "verificationUrl": "https://account.example.com/auth/verify#<token>",
  "expiresIn": 900
}
```

Adapter kirish havolasini o‘zgartirmasdan yuboradi, qabul qilsa `2xx` qaytaradi va ommaviy route bilan ochilmaydi. Xatoga uchraganda ilova havolani bekor qiladi. Lokal integratsiya uchun `AUTH_RATE_KEY` qiymatini `backend/` ichida, mavjud `.dev.vars` faylini ustidan yozmasdan, quyidagicha yaratish mumkin.

```sh
(umask 077; set -C; node -e 'console.log("AUTH_RATE_KEY=" + require("node:crypto").randomBytes(32).toString("hex"))' > .dev.vars)
```
