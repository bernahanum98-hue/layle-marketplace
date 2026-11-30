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

## Email adapterini ulash

Staging konfiguratsiyasida `AUTH_EMAIL` nomli Cloudflare Service Binding ichki email Worker’iga ulanadi. Ilova binding orqali `POST https://auth-email.internal/send` ga JSON yuboradi.

```json
{
  "to": "buyer@example.com",
  "verificationUrl": "https://account.example.com/auth/verify#<token>",
  "expiresIn": 900
}
```

Adapter kirish havolasini o‘zgartirmasdan yuboradi, qabul qilsa `2xx` qaytaradi va ommaviy route bilan ochilmaydi. Xatoga uchraganda ilova havolani bekor qiladi. Pochta xizmatining o‘zi ushbu branchda tanlanmagan. Lokal integratsiya uchun `AUTH_RATE_KEY` qiymatini `backend/` ichida, mavjud `.dev.vars` faylini ustidan yozmasdan, quyidagicha yaratish mumkin.

```sh
(umask 077; set -C; node -e 'console.log("AUTH_RATE_KEY=" + require("node:crypto").randomBytes(32).toString("hex"))' > .dev.vars)
```
