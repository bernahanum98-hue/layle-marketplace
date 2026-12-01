# LAYLE SHOP GLOBAL Worker

`src/worker.mjs` API yo‘llari va HTTP chegarasini, `src/auth.mjs` hisob va sessiya amallarini, `migrations/` D1 sxemasini saqlaydi. `MEDIA` keyingi media oqimi uchun yopiq R2 bog‘lanishi. `/shop` va `/account` Worker originida ochiladi. `build:assets` skripti vitrina kodini, LAYLE logotipini va mavjud mahsulot medialarini `public/shop-assets/` ichiga nusxalaydi.

## Lokal tekshiruv

Node.js 24 bilan `backend/` ichida bajaring.

```sh
npm ci
npm test
npm run db:local
npm run dev
```

`https://localhost:8787/shop` vitrinani, `/account` kabinetni ochadi. `wrangler.toml` dagi D1 identifikatori lokal test uchun. Email yuboruvchi binding yo‘q konfiguratsiyada login so‘rovi `503` qaytaradi. `npm test` email adapteri, D1 va R2 ni Miniflare orqali mahalliy ishga tushiradi. Chromium o‘rnatilgan muhitda `CHROMIUM_EXECUTABLE=/usr/bin/chromium npm test` haqiqiy brauzerda vitrina, email kirishi, checkout va kabinet oqimini ham tekshiradi. Testda tashqi hisob kerak emas.

## API

| Usul va yo‘l | Jarayon |
| --- | --- |
| GET `/api/v1/health` | Worker javob beradi |
| GET `/auth/sign-in` | Email kiritish sahifasi |
| POST `/api/v1/auth/email/request` | `{"email":"buyer@example.com"}` qabul qiladi va `202` qaytaradi |
| GET `/auth/verify` | Havoladagi tokenni tasdiqlash sahifasi |
| POST `/api/v1/auth/email/verify` | `{"token":"…"}` va so‘rovni boshlagan brauzer cookie’si bilan sessiya yaratadi |
| POST `/api/v1/auth/email/verify-code` | `{"email":"buyer@example.com","code":"01234567"}` qiymatlari bilan sessiya yaratadi |
| GET `/api/v1/auth/me` | Faol sessiyadan hisob identifikatori, tasdiqlangan email va rollarni qaytaradi |
| POST `/api/v1/auth/logout` | Joriy sessiyani bekor qiladi |
| GET `/api/v1/markets` | Faol davlatlar, valyutalar va ularning mayda birlik aniqligi |
| GET `/api/v1/sellers/mine` | Sotuvchi roliga ega hisobning faol do‘konlari |
| GET yoki POST `/api/v1/sellers/<sellerId>/products` | Mahsulotlarni sahifalab ko‘rish yoki qoralama yaratish |
| GET yoki POST `/api/v1/sellers/<sellerId>/products/<id>` | Variantlarni ko‘rish yoki mahsulot nomi va holatini yangilash |
| POST `/api/v1/sellers/<sellerId>/products/<id>/variants` | Yangi SKU, razmer va rang yaratish |
| POST `/api/v1/sellers/<sellerId>/variants/<id>/stock` | Variantning sotuvga mavjud qoldig‘ini yangilash |
| POST `/api/v1/sellers/<sellerId>/variants/<id>/price` | Variant narxini sozlangan valyutada yozish |
| GET yoki POST `/api/v1/sellers/<sellerId>/products/<id>/image` | Sotuvchiga o‘z rasmini ko‘rish yoki qoralamaga yuklash |
| GET `/api/v1/admin/products` | Admin moderatsiya navbatini sahifalab ko‘radi |
| GET `/api/v1/admin/products/<id>` | Admin navbatdagi mahsulot variantlarini ko‘radi |
| GET `/api/v1/admin/products/<id>/image` | Admin navbatdagi mahsulot rasmini ko‘radi |
| POST `/api/v1/admin/products/<id>/review` | Admin mahsulotni tasdiqlaydi yoki sabab bilan rad etadi |
| GET yoki POST `/api/v1/admin/order-reservations` | Admin bozorning band qilish muddatini ko‘radi yoki yangilaydi |
| GET `/media/products/<id>` | Tasdiqlangan faol mahsulotning asosiy rasmini uzatadi |
| GET `/api/v1/catalog?country=UZ` | Faol bozordagi variantlar, valyuta, narx va mavjudlik |
| POST `/api/v1/orders` | Xaridor sessiyasi bilan bitta sotuvchiga buyurtma beradi |
| GET `/api/v1/orders` | Xaridorning buyurtmalarini ro‘yxatlaydi. `sellerId` berilsa, sotuvchi o‘z do‘konining buyurtmalarini ko‘radi |
| GET `/api/v1/orders/<id>` | Xaridor yoki do‘kon egasiga buyurtma va qatorlarini ko‘rsatadi |
| POST `/api/v1/orders/<id>/cancel` | Xaridorning `pending` buyurtmasini bekor qiladi va qoldiqni qaytaradi |
| POST `/api/v1/orders/<id>/confirm` | Faol do‘kon egasi `pending` buyurtmasini `confirmed` holatiga o‘tkazadi |
| POST `/api/v1/orders/<id>/ship` | Faol do‘kon egasi `confirmed` buyurtmasini jo‘natadi va kuzatuv ma’lumotini kiritishi mumkin |
| POST `/api/v1/orders/<id>/receive` | Xaridor o‘zining `shipped` buyurtmasini olganini tasdiqlaydi |

POST so‘rovlarida `Origin` Worker sozlamasidagi `APP_ORIGIN` bilan teng bo‘lishi shart. Email endpointlari `application/json` va ko‘pi bilan 2048 bayt qabul qiladi. Email manzilida ASCII ishlatiladi, bo‘sh joylar qirqiladi va registr kichraytiriladi. Unicode manzillar va xalqaro domenlar uchun moslik siyosati keyingi bosqichda belgilanadi.

## Sotuvchi katalogi

Kabinetda faol do‘konni tanlang va mahsulot qoralamasini yarating. SKU, razmer va rang variantini qo‘shing. Kamida bitta variantga sozlangan valyutada narx kiritib, mahsulotni ko‘rib chiqishga yuboring. Admin tasdiqlagach, vitrina bozor valyutasidagi narxi bor variantlarni ko‘rsatadi.

- Mahsulot yaratishda `id` va `name`, variant yaratishda `id`, `sku`, `size` va `color` yuboriladi. Yaratish uchun UUID ishlating. Tarmoq uzilsa, ayni UUID va qiymatlar bilan qayta yuborish mumkin.
- Mahsulotni yangilashda `name`, `status`, `expectedName`, `expectedStatus` va `expectedModerationVersion` yuboriladi. `active` so‘rovi qoralamani ko‘rib chiqish navbatiga qo‘yadi. Navbatdagi yoki sotuvdagi mahsulot nomi, variantlari va rasmi uchun avval uni qoralamaga qaytaring.
- Narx uchun `currency`, `amountMinor` va `expectedAmountMinor` yuboriladi. Birinchi narxda kutilayotgan qiymat `null`. `amountMinor` valyutaning mayda birligidagi musbat butun son va eng ko‘pi bilan 1 000 000 000 000.
- Qoldiq uchun `stock` va variantni o‘qiganda olingan `stockVersion` qiymatini `expectedVersion` sifatida yuboring. 0 dan 1 000 000 000 gacha bo‘lgan sotuvga mavjud miqdorni kiriting. `409` qaytsa, variantni qayta ochib, joriy qoldiqni tekshiring.
- Mahsulotlar va variantlarda `nextAfter` berilsa, keyingi sahifani `after` bilan so‘rang.

Admin kabinetdagi moderatsiya bo‘limida mahsulot va rasmini ko‘radi. Qaror uchun `decision` (`approved` yoki `rejected`), navbatdagi `moderationVersion` va rad etishda `reason` yuboriladi. Qaror saqlanishi uchun oxirgi 10 daqiqada email orqali kirilgan sessiya kerak. `admin` roli nazorat qilinadigan operator jarayonida tayinlanadi.

Mahsulotga bir dona asosiy JPEG yoki PNG rasmni fayl tanlash orqali yuklang. API xom tasvir baytlari va shu rasmga mos `Content-Type` qabul qiladi. Hajm chegarasi 2 MiB, har bir o‘lcham chegarasi 4096 piksel. Rasm yuklash uchun `MEDIA` nomli yopiq R2 binding kerak.

Worker yangilanishidan oldin `0005_stock_version.sql` va `0006_catalog_review.sql` migratsiyalari qo‘llanadi. Ikkinchi migratsiya oldindan faol mahsulotlarning sotuv holatini saqlaydi.

## Buyurtma API’sidan foydalanish

Avval katalogdan `sellerId`, `variantId`, `currency` va `unitPriceMinor` qiymatlarini oling. Katalog javobida `nextAfter` bo‘lsa, keyingi sahifani `after` bilan so‘rang. Buyurtmalar ro‘yxati uchun `nextBefore` qiymatini `before` sifatida yuboring.

`POST /api/v1/orders` uchun 16–64 belgili `Idempotency-Key` sarlavhasini yuboring. Har yangi checkout uchun yangi kalit yarating va tarmoq uzilganda ayni kalit hamda ayni mazmun bilan qayta urinib ko‘ring.

```json
{
  "country": "UZ",
  "currency": "UZS",
  "sellerId": "seller-01",
  "lines": [{ "variantId": "variant-01", "quantity": 1, "unitPriceMinor": 2500000 }]
}
```

Worker bitta sotuvchi va ko‘pi bilan 10 ta noyob variantni qabul qiladi. Bozor, sotuvchi va mahsulot faol bo‘lishi, har bir narx va miqdor D1 dagi qiymatlarga mos kelishi shart. Buyurtma, qatorlar va qoldiq bitta tranzaksiyada yoziladi. Yangi buyurtma `201`, takror yuborilgan ayni buyurtma `200` qaytaradi. Qiymatlar o‘zgarganda, qoldiq yetmaganda yoki kalit boshqa savat uchun qayta ishlatilganda `409` qaytadi.

Sotuvchi kabinetida buyurtma tafsilotlarini ochib, tasdiqlash va jo‘natilgan deb belgilash mumkin. Bu amallar buyurtma va qatorlarini `200` bilan qaytaradi, ombor qoldig‘iga tegmaydi. Buyurtma so‘ralgan holatda bo‘lsa, ayni so‘rov qayta yuborilganda ham `200` qaytadi. Joriy holat amaldagi o‘tishga mos kelmasa, `409` qaytadi. Xaridor buyurtma holatini o‘z kabinetida ko‘radi.

Admin bozor sozlamasiga `country`, `reservationMinutes` va `expectedMinutes` yuboradi. Muddat 1 dan 10 080 daqiqagacha yoki muddatsiz band qilish uchun `null`. Yangi buyurtma o‘sha paytdagi muddatni saqlaydi va `pendingExpiresAt` ni Unix soniyalarida qaytaradi. Muddati o‘tgan buyurtmani tasdiqlash rad etiladi. Rejalashtirilgan Worker vazifasi uni `cancellationReason: "expired"` bilan bekor qiladi va qoldiqni qaytaradi. Worker yangilanishidan oldin `0007_order_reservations.sql` migratsiyasi qo‘llanadi.

Jo‘natishda `shipmentCarrier` va `trackingNumber` birga yuborilishi mumkin. Kuzatuv raqami 1–64 ta lotin harfi, raqam, tire yoki pastki chiziqdan iborat bo‘ladi va harf yoki raqam bilan boshlanadi. Sotuvchi kuzatuv ma’lumotini kabinetdan qo‘lda kiritadi. Xaridorning qabul tasdig‘i `delivered` holatini yozadi. `shippedAt` va `deliveredAt` Unix soniyalarida qaytadi. Bu o‘zgarish uchun `0008_order_tracking.sql` migratsiyasi kerak.

Javobdagi `subtotalMinor` mahsulotlar jamini valyutaning mayda birligida beradi. To‘lov, yetkazish, bojxona va soliq keyingi bosqichlarda ulanadi. Staging vitrinasini tekshirish uchun faol bozor, sotuvchi, mahsulot, variant va narx test yozuvlari kerak. Katalogdagi rasm D1 dagi `product_media.object_key` orqali tasdiqlangan mavjud statik rasmga biriktiriladi.

## Staging sinovi

### Staging domeni bo‘lmasa

Resend Free’da sinov qutisi sifatida ishlatiladigan email bilan hisob oching. Resend’ning `onboarding@resend.dev` jo‘natuvchisi test xatini shu Resend hisobiga biriktirilgan manzilga yuboradi. [Resend test jo‘natuvchisi](https://resend.com/docs/knowledge-base/403-error-resend-dev-domain) · [Free reja](https://resend.com/pricing)

1. `wrangler.staging.toml` nusxasidan `[[send_email]]` blokini va `STAGING_EMAIL_FROM` qiymatini olib tashlang.
2. Resend’da `Sending access` turidagi kalit yarating. Cloudflare Dashboard’da `layle-marketplace-staging` Worker’i sozlamalariga `STAGING_RESEND_API_KEY` va `STAGING_EMAIL_TO` sirlarini kiriting. Ikkinchisiga Resend hisobining email manzilini yozing.
3. Pastdagi staging sinovining 4 va 5-qadamlarini bajaring. Boshqa emailga so‘rov yuborilganda Worker javob qaytaradi va xat yaratmaydi.

### Tasdiqlangan Cloudflare domeni bilan

Workers Free rejasida Cloudflare hisobida tasdiqlangan manzilga test xati yuborish bepul. Jo‘natuvchi sifatida Cloudflare Email Sending’da ro‘yxatga olingan domenning `signin-staging` manzili ishlatiladi. [Email Sending qo‘llanmasi](https://developers.cloudflare.com/email-service/get-started/send-emails/)

1. LAYLE SHOP Cloudflare hisobida Email Sending domenini ulang va bitta sinov pochta qutisini tasdiqlang. Mavjud DNS pochta yozuvlarini ko‘rib chiqing.
2. `wrangler.staging.example.toml` faylidan Git’ga kiritilmaydigan `wrangler.staging.toml` nusxasini oling. `APP_ORIGIN` ga staging Worker’ning aniq HTTPS manzilini qo‘ying. `STAGING_EMAIL_FROM` va `allowed_sender_addresses` ga bir xil jo‘natuvchini, `STAGING_EMAIL_TO` va `destination_address` ga bir xil tasdiqlangan test manzilini yozing.
3. Staging uchun alohida D1 ishlating va uning identifikatorini konfiguratsiyaga kiriting. Agar R2 hisobda allaqachon faol bo‘lsa, staging uchun yopiq bucket bog‘lang. Email sinovi R2 ga bog‘liq emas. Staging uchun mustaqil `AUTH_RATE_KEY` qiymatini Cloudflare Worker siri sifatida kiriting.
4. Staging uchun D1 migratsiyalarini ishlating, `npm run build:assets` buyrug‘ini bajaring va Worker’ni `wrangler.staging.toml` konfiguratsiyasi bilan qo‘lda joylashtiring. `/shop` va `/auth/sign-in` yo‘llarini oching.
5. Sinov manzili bilan xat so‘rang. Xatdagi 8 xonali kodni `/auth/sign-in#code` sahifasida, xat yuborilgan email bilan kiriting. Kabinet ochilishi va `/api/v1/auth/me` hisobni qaytarishini tekshiring. Shu kod yoki xatdagi havola qayta ishlatilganda rad etilishini tekshiring. Keyingi xatdagi havolani so‘rov yuborilgan brauzerda ochib, tasdiqlashni sinang. Oxirida `POST /api/v1/auth/logout` dan so‘ng `/me` uchun `401` qaytishini tasdiqlang.

`npm test` lokal Email Sending va Resend API simulyatorlarida xat, kod, havola va sessiya oqimlarini tekshiradi. Lokal testlar haqiqiy xat yubormaydi.

## Ichki email adapteri shartnomasi

`STAGING_EMAIL` ishlatilmagan muhitda `AUTH_EMAIL` nomli Cloudflare Service Binding ichki email Worker’iga ulanishi mumkin. Ilova binding orqali `POST https://auth-email.internal/send` ga JSON yuboradi.

```json
{
  "to": "buyer@example.com",
  "verificationUrl": "https://account.example.com/auth/verify#<token>",
  "code": "01234567",
  "expiresIn": 900
}
```

Adapter 8 xonali kod va kirish havolasini o‘zgartirmasdan yuboradi, qabul qilsa `2xx` qaytaradi va ommaviy route bilan ochilmaydi. Xatoga uchraganda ilova kod va havolani bekor qiladi. Lokal integratsiya uchun `AUTH_RATE_KEY` qiymatini `backend/` ichida, mavjud `.dev.vars` faylini ustidan yozmasdan, quyidagicha yaratish mumkin.

```sh
(umask 077; set -C; node -e 'console.log("AUTH_RATE_KEY=" + require("node:crypto").randomBytes(32).toString("hex"))' > .dev.vars)
```
