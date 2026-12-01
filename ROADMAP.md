# LAYLE SHOP GLOBAL rivojlanish rejasi

## Mavjud kod auditi

Audit `main` branchining `be313eb` commitiga va repozitoriydagi `cloudflare-orders` (`fb6ea04`), `sales-order-system` (`d9cbea6`) hamda `layle-marketplace-experience` (`469a658`) branchlaridagi avvalgi savdo kodiga asoslangan. Cloudflare hisobi, ishlayotgan muhitlar va real mijoz bazalari audit doirasidan tashqarida qoldi.

| Ustuvorlik | Topilma | Amal |
| --- | --- | --- |
| Yuqori | `index.html` dagi xaridor, sotuvchi va admin yorliqlari brauzerda ochiladi. `checkout()`, `approve()` va `remove()` faqat `localStorage` holatini o‘zgartiradi. | Demo ma’lumotlarini alohida saqlash. Haqiqiy hisob va huquqlarni D1 orqali yuritish. |
| Yuqori | Tarixiy Cloudflare va Node variantlari sotuvchini umumiy Basic Auth paroli bilan tekshiradi. Alohida foydalanuvchi va sotuvchiga tegishlilik chegarasi yo‘q. Eski Node variantida urinishlar jarayon xotirasida hisoblanadi. | Eski panelni yopiq holda qoldirish. Shaxsiy sessiya, sotuvchiga tegishlilik tekshiruvi va imtiyozli amallar auditini joriy etish. |
| Yuqori | Brauzerdagi demo narx va miqdor server tomonidan tekshirilmaydi. Denim savati aloqa xabari tayyorlaydi. Tarixiy D1 branchi tasdiqlashda qoldiq ayiradi va bitta do‘konga mo‘ljallangan. | Yangi sxemada variant, sotuvchi, valyuta va buyurtma ajratildi. Navbatdagi bosqichda hisob-kitob va ombor o‘zgarishini bitta D1 tranzaksiyasida bajarish. |
| O‘rta | Brauzer holatidagi ayrim identifikator va miqdorlar HTML shablonlariga bevosita qo‘yilgan. | Demo shablonlarida matn qiymatlari kodlandi va tugmalarga uzatiladigan identifikatorlar raqamga o‘tkazildi. Hisob sahifalari alohida origin va nonce asosidagi CSP bilan loyihalandi. |
| O‘rta | Oltita til uchun matnlar, lokal USD narxlari va WhatsApp/Telegram so‘rovlari mavjud. Davlat, prefiks, valyuta, bojxona va kargo bo‘yicha savdo konfiguratsiyasi yo‘q. | Davlat va valyuta kataloglari, xalqaro prefiks, bozor va lokal sozlamasi sxemasi qo‘shildi. |
| O‘rta | Asosiy branchda backend konfiguratsiyasi, migratsiya, test yoki GitHub Actions deploy workflow fayli mavjud emas edi. | Worker, D1 migratsiyalari va mahalliy testlar qo‘shildi. |

Git tarixida keng tarqalgan kalit formatlari va maxfiy fayl nomlari bo‘yicha boshlang‘ich tekshiruvda moslik topilmadi. GitHub hisobidagi maxfiy qiymatlar va tashqi deploy sozlamalari tekshirilmadi.

## 1-bosqich. Backend, D1 va hisoblar

- `backend/` ichida HTTPS Worker va `/api/v1` yo‘llari. Vitrina mavjud statik manzilida xizmat qilishi, akkaunt Worker’i esa ajratilgan origin’da ishlashi ko‘zda tutilgan.
- D1 migratsiyalari foydalanuvchi, rol, email tokenlari, sessiya, sotuvchi, mahsulot, razmer, rang, qoldiq, narx, buyurtma va bozorlar uchun jadvallar yaratadi. Bir buyurtma bir sotuvchiga tegishli. Kelajakdagi ko‘p sotuvchili savat har bir sotuvchi uchun alohida buyurtma yaratadi.
- R2 bog‘lanishi tayyor. R2 obyekt kalitlarini D1 dagi mahsulotga bog‘lash mumkin. Media yuklash va e’lon qilish ruxsatlari keyingi bosqichda joriy etiladi.
- Telefon, Google va Apple uchun identifikatorlar jadvali tayyor. Email orqali bir martalik kirish, joriy foydalanuvchi va rollarni ko‘rish, sessiyani yangilash va tugatish tayyor. Email yuborish uchun ichki adapter shartnomasi berilgan. Test mahalliy adapterdan foydalanadi. Real pochta yetkazish adapteri keyingi integratsiyada ulanadi.
- Logotip, mahsulot rasmlari va video mavjud fayllardan olinadi. Brauzerdagi demo savat va buyurtmalar haqiqiy bazaga import qilinmaydi.

## 2-bosqich. Hisoblarni ulash va rollarga mos panellar

- Staging bitta tasdiqlangan sinov manziliga Resend yoki Cloudflare Email Sending orqali xat yuboradi. Xatda brauzerga bog‘langan havola va istalgan brauzerda kiritiladigan 8 xonali bir martalik kod bor.
- Telefonni E.164 formatiga telefon metadata kutubxonasi bilan o‘tkazish va egalikni SMS kod bilan tekshirish. Bitta xalqaro kodni bir necha davlat ishlatishi mumkin. Qayta biriktirilgan raqamlar uchun hisob tiklash jarayoni kerak.
- Google va Apple kirishini [OpenID Connect](https://openid.net/specs/openid-connect-core-1_0.html) asosida ulash. `state`, `nonce`, imzo va claim tekshiruvlarini joriy etish. Provayder qo‘llaydigan joyda PKCE ishlatish. Identifikatorni `issuer` va `subject` bo‘yicha saqlash. Hisoblarni bog‘lashdan oldin har ikki hisobga egalikni tekshirish.
- Xaridor o‘z buyurtmalari va qaytarishlarini ko‘radi. Sotuvchi o‘z katalogi, qoldig‘i va jo‘natmalarini boshqaradi. Admin moderatsiya, sotuvchi holati va nizolarni yuritadi. Har bir API amali rolga va yozuvga tegishlilikka qarab tekshiriladi. Admin va imtiyozli sotuvchi amallari uchun MFA yoki qayta tasdiqlash qo‘llanadi.

## 3-bosqich. Katalog, buyurtma va ombor

- Sotuvchi kabinetida mahsulot qoralamasi, SKU, razmer, rang, valyuta bo‘yicha narx va sotuvga mavjud qoldiq boshqariladi. Sotuvchi PNG yoki JPEG asosiy rasmni yuklaydi hamda narx qo‘shilgan mahsulotni moderatsiyaga yuboradi yoki arxivlaydi.
- Admin navbatdagi mahsulot tafsilotlari va rasmini ko‘rib, tasdiqlaydi yoki sabab bilan rad etadi. Qaror D1 auditiga yoziladi. R2 yopiq saqlanadi, Worker tasdiqlangan faol mahsulot rasmini vitrinaga uzatadi.
- Checkout API faol variant, narx, valyuta va qoldiqni D1 dan tekshiradi. Buyurtma va qoldiq bitta tranzaksiyada yoziladi. Takroriy so‘rovlar idempotency kaliti va so‘rov xeshi orqali aniqlanadi. Xaridor kutayotgan buyurtmasini bekor qilganda qoldiq bir marta qaytadi. Xaridor va do‘kon egasi o‘z buyurtmalarini API orqali ko‘radi.
- Worker’dagi `/shop` vitrinasi faol bozor va variantlarni API’dan yuklaydi. `/account` sahifasida xaridor va sotuvchi o‘z buyurtmalarini ko‘radi. Buyurtma javobi uzilsa, vitrina o‘sha xarid kaliti bilan qayta tekshiradi.
- Sotuvchi kabinetida faol do‘kon egasi buyurtmani tasdiqlaydi, jo‘natish vaqtida kargo nomi va kuzatuv raqamini kiritadi. Xaridor tafsilotlarni ko‘radi va buyurtmani olganini tasdiqlaydi.
- Admin har bir bozor uchun band qilish muddatini belgilaydi. Muddati o‘tgan tasdiqlanmagan buyurtmalar Worker vazifasida bekor qilinadi va qoldig‘i qaytariladi.
- Keyingi ishlar — sotuvchi profilini moderatsiya qilish va kargo provayderidan kuzatuv hodisalarini olish.
- Tarixiy savdo bazasi ishlatilgan bo‘lsa, alohida zaxira va yangi sxemaga moslashtirish sinovi kerak. Bozor, sotuvchi, SKU va valyuta qo‘lda solishtiriladi. Narx, zaxira miqdori va mijoz ma’lumotlarining kelib chiqishi tekshiriladi.

## 4-bosqich. Xalqaro savdo, to‘lov va huquqlar

- Turkiya, MDH mamlakatlari, AQSH, Yevropa, arab davlatlari va Eron uchun mamlakat hamda yo‘nalish kesimida tasdiqlangan sozlamalar. Har bir bozorga valyuta, to‘lov usuli, yetkazish, soliq, bojxona, cheklov va qaytarish qoidalari biriktiriladi. Huquqiy va provayder cheklovlari tekshirilgandan keyin bozor yoqiladi. Yangi bozorlar sxemada sukut bo‘yicha o‘chiq.
- Narxlar valyutaning mayda birligida saqlanadi. Yetkazish, konvertatsiya, soliq, bojxona, komissiya va ustama qoidalarining versiyasi va buyurtma vaqtidagi summalari alohida saqlanadi.
- Yetkazish va to‘lov tasdiqlari, xaridor va sotuvchi huquqlari, hududiy qaytarish muddatlari, refund va nizolar uchun dalillar, eskalatsiya va audit tarixi. Har bozor uchun maxfiylik va ma’lumotlarni saqlash muddati belgilanadi.

## 5-bosqich. AI, jonli savdo va mobil ilova

API va rol nazorati barqarorlashgach, AI yordamchisi uchun tasdiqlangan katalog ma’lumotlari, jonli savdo uchun real vaqt zaxirasi va mobil ilova uchun OAuth hamda bildirishnoma integratsiyasi qo‘shiladi.

Har bir bosqich alohida branch, test va PR orqali ko‘rib chiqiladi. Staging hamda production muhitlariga ko‘chirish va pullik xizmat tanlash loyiha egasining ruxsati bilan amalga oshiriladi.
