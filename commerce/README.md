# Layleshop savdo tizimi

Buyurtma so‘rovi asosiy katalogdagi uchta aksiya mahsulotiga ishlaydi. Katalogdagi sinov mahsulotlari demo savatchasida qoladi. Xaridor kuzatuv havolasi orqali buyurtma holati va yakuniy summani ko‘radi. Sotuvchi `/seller/` sahifasida mavjud qoldiq, yetkazish haqi, qo‘lda tasdiqlanadigan to‘lov va jo‘natmani boshqaradi.

## Mahalliy ishga tushirish

Node.js 24 va repozitoriy nusxasi kerak. Repozitoriy ildizidan `node commerce/server.mjs` buyrug‘ini ishga tushiring. Serverga terminal yoki hosting sozlamalari orqali quyidagilarni bering.

| Sozlama | Vazifasi |
| --- | --- |
| `SHOP_ADMIN_PASSWORD` | Kamida 16 belgili kuchli maxfiy parol. Sotuvchi foydalanuvchi nomi `seller`. |
| `SHOP_DATABASE` | SQLite faylining yo‘li. Standart `./data/layleshop.sqlite`. |
| `SHOP_ORIGIN` | Mahalliy testda `http://localhost:8080`, hostingda do‘konning aniq HTTPS origin manzili. |
| `PORT` | Standart port `8080`. |
| `BIND_HOST` | Standart interfeys `127.0.0.1`. Izolyatsiyalangan hosting konteynerida zarur bo‘lsa `0.0.0.0`. |
| `SHOP_CLIENT_IP_HEADER` | Ixtiyoriy. Faqat ishonchli proksi tashqaridan kelgan qiymatni o‘chirib, o‘zi yozadigan IP sarlavhasi. |

## Hosting

Node jarayoni va doimiy diskni qo‘llaydigan hosting kerak. SQLite faylini doimiy diskka joylang, yagona server nusxasini ishga tushiring va tashqi trafikni HTTPS orqali qabul qiling. HTTP so‘rovlarini proksi darajasida HTTPS’ga yo‘naltiring. Maxfiy parol va ma’lumotlar bazasini repozitoriyga qo‘shmang. Ishlayotgan bazani muntazam SQLite backup amali bilan zaxiralang. GitHub Pages statik vitrinani ochadi, serverni ishga tushirmaydi.

Birinchi ishga tushganda haqiqiy qoldiq noma’lum bo‘lgani uchun uchta variant qoldig‘i 0 bo‘ladi. `/seller/` panelida mavjud donalarni kiriting. Xaridorning so‘rovi mahsulotni band qilmaydi. Tasdiqlash bittadan ortiq o‘lcham sotilib ketmasligi uchun qoldiqni tranzaksiyada ayiradi. Tasdiqlangan, hali jo‘natilmagan va to‘lanmagan buyurtma bekor qilinsa, qoldiq qaytariladi.

To‘lovni mijoz bilan kelishilgandan keyin panelda belgilang. Jo‘natish uchun tasdiqlangan to‘lov va kuzatuv raqami talab qilinadi. Bank kartasi ma’lumotlari formaga kiritilmaydi.
