# Layleshop Cloudflare Free

Cloudflare Worker mavjud Layleshop sahifasi va buyurtma API’larini bitta HTTPS manzilidan xizmat qiladi. D1 buyurtmalar va qoldiqni saqlaydi. Sayt formasi server tayyor bo‘lganda savatchada ochiladi. Sotuvchi paneli shu manzilning `/seller/` bo‘limida ishlaydi.

## Mahalliy sinov

Node.js 24 ishlatiladi. Repozitoriy ildizidan:

```sh
node cloudflare/build-assets.mjs
npx wrangler@4.169.1 d1 migrations apply DB --local
npx wrangler@4.169.1 dev --local --var SHOP_ADMIN_PASSWORD:Layle-Local-Test-Only
```

Wrangler ko‘rsatgan URL’ni oching. Mahalliy sotuvchi foydalanuvchi nomi `seller`. Mahalliy sinov uchun yozilgan parol va buyurtmalar jonli do‘konga ko‘chirilmaydi.

## Cloudflare hisobida ishga tushirish

1. O‘zingizga tegishli Cloudflare hisobiga kiring. Workers Free rejasida qoling. Agar Wrangler ishlatilsa, `npx wrangler@4.169.1 login` bilan shu hisobni ulang.
2. Hisobda `layleshop-orders` nomli D1 bazasini yarating yoki ushbu loyiha uchun avval yaratilgan bazadan foydalaning. Wrangler’dagi `DB` bog‘lanishiga Cloudflare bergan `database_id` ni qo‘shing. `npx wrangler@4.169.1 d1 migrations apply DB --remote` bilan sxemani qo‘llang.
3. Ildizdan `node cloudflare/build-assets.mjs` va `npx wrangler@4.169.1 deploy` ni bajaring. Agar Workers Builds ishlatilsa, `node cloudflare/build-assets.mjs` qurish, `npx wrangler@4.169.1 deploy` joylash buyrug‘i bo‘ladi.
4. `SHOP_ADMIN_PASSWORD` ni Cloudflare’ning Worker sirlari bo‘limida yoki `npx wrangler@4.169.1 secret put SHOP_ADMIN_PASSWORD` orqali xavfsiz kiriting. Kamida 16 belgili kuchli noyob parol ishlating. Sir ma’lumotini GitHub konfiguratsiyasiga kiritmang.
5. Cloudflare bergan do‘kon manzilini va `/api/shop` holatini tekshiring. Holat `{"active":true}` bo‘lsa, sotuvchi paneliga `seller` nomidan kirib haqiqiy qoldiqni kiriting, keyin sinov buyurtmasini bajaring. Worker avtomatik ochadigan `workers.dev` manzili orqali boshlash mumkin.

Baza qo‘llanmaguncha va sotuvchi siri o‘rnatilmaguncha buyurtmalarni qabul qilish yoqilmaydi. Qoldiq dastlab 0. To‘lov hozir sotuvchi panelida qo‘lda tasdiqlanadi. Cloudflare Free foydalanish limitlariga rioya qiling va mijoz ma’lumotlari uchun zaxira hamda saqlash tartibini do‘kon ishga tushganda belgilang.
