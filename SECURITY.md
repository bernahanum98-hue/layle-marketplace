# LAYLE SHOP GLOBAL xavfsizligi

## Zaiflik haqida xabar berish

GitHub’da `Security → Report a vulnerability` mavjud bo‘lsa, shu yopiq kanal orqali xabar yuboring. Aks holda repozitoriy egasining tasdiqlangan shaxsiy kanalidan foydalaning. Xabarga ta’sirlangan versiya, yo‘l va xavfni tushunishga yetarli tafsilotni kiriting. Mijoz ma’lumotlarini niqoblang va maxfiy qiymatlarni xabarga qo‘shmang.

## Birinchi bosqichdagi nazoratlar

- Email havolasining 256 bitli tasodifiy tokeni 15 daqiqada eskiradi. D1 token va uni so‘ragan brauzer cookie’sining SHA-256 xeshlarini saqlaydi. Tasdiqlash muddati o‘tmagan tokenni shartli `DELETE … RETURNING` bilan bir marta iste’mol qiladi. Shu operatsiyadan keyin baza vaqtincha ishlamasa, foydalanuvchi yangi havola so‘raydi.
- Havoladagi token fragmentda turadi. Tasdiqlash sahifasi fragmentni manzil satridan olib tashlaydi va foydalanuvchi tugmani bosganda uni POST orqali yuboradi. Email adapteri havolani tracking yo‘naltirishisiz jo‘natishi kerak.
- 8 xonali email kodi tasodifiy yaratiladi va 15 daqiqa amal qiladi. D1 da kodning email manziliga bog‘langan HMAC xeshi saqlanadi. Bir email uchun faqat so‘nggi so‘rovning kodi ishlaydi va beshta xato urinishdan keyin u bloklanadi. Kod yoki uning xatidagi havola ishlatilganda, ikkalasi ham birga bekor bo‘ladi. Kodni boshqa brauzerda ham kiritish mumkin.
- Sessiya tokeni serverda xeshlangan holda saqlanadi. `__Host-` cookie’lari `Secure`, `HttpOnly`, `SameSite=Strict` va `Path=/` bilan yuboriladi. Kirishda joriy cookie sessiyasi almashtiriladi, chiqishda tegishli sessiya bekor qilinadi. Sessiya muddati 7 kun.
- Yangi hisobga `buyer` roli beriladi. Rollar va faol hisob holati D1 dan har so‘rovda o‘qiladi. Sotuvchi va admin huquqlari tayinlash uchun ochiq endpoint mavjud emas. Vaqtincha bloklangan hisobni qayta ochishda sessiyalar saqlanadi. Hisob buzilgan bo‘lsa, operator sessiyalarni o‘chirishi kerak.
- Worker kanonik HTTPS origin bilan ishlaydi. O‘zgarish kiritadigan so‘rovlar aynan shu `Origin` sarlavhasini talab qiladi. Auth sahifalarida nonce asosidagi CSP, barcha javoblarda `no-store` va `no-referrer` ishlatiladi. Vitrinaning demo JavaScript’i hisob Worker’i originidan xizmat qilmasligi kerak.
- Login urinishlari D1 da 15 daqiqali oynada hisoblanadi. IP bo‘yicha email so‘rovi 20 ta, tasdiqlash 30 ta. Email bo‘yicha yuborish 3 ta. Chegaraga yetgan email uchun ham odatdagi `202` qaytadi. IP manzili Cloudflare bergan `CF-Connecting-IP` orqali olinadi. Hisoblagich kalitlari HMAC bilan himoyalanadi. Cron eskirgan yozuvlarni tozalaydi.
- Staging email bog‘lanishida bitta jo‘natuvchi va bitta tasdiqlangan qabul qiluvchi sozlanadi. Worker boshqa email uchun odatdagi `202` javobini qaytaradi va havola yaratmaydi. Cloudflare bog‘lanishi ham jo‘natuvchi va qabul qiluvchini tekshiradi.
- Domensiz Resend sinovi faqat Resend hisobi emailiga yuboriladi. Worker API kalitini `https://api.resend.com/emails` ga yuboradi va boshqa URL’ga yo‘naltirishlarni rad etadi. Kalit va test qutisi Worker sirlari sifatida kiritiladi.
- D1 so‘rovlari parametr bilan bajariladi. DB, email adapteri yoki so‘rov sarlavhalaridagi maxfiy tafsilotlar xato javoblari va loglarga kiritilmaydi. R2 yopiq bucket bo‘lib, Worker mahsulot holati yoki foydalanuvchi roliga qarab rasmni uzatadi.
- Buyurtmani faqat xaridor roli yaratadi va bekor qiladi. Buyurtmani xaridor yoki faol do‘konning sotuvchi roliga ega egasi o‘qiydi. Checkout narxni serverdagi qiymat bilan solishtiradi va qoldiqni D1 tranzaksiyasida ayiradi. Bekor qilishda `pending` holati bir marta o‘zgaradi va qoldiq ayni tranzaksiyada qaytariladi.
- Sotuvchining tasdiqlash va jo‘natish amallarida D1 faol hisob, sotuvchi roli, faol do‘kon egaligi hamda buyurtmaning joriy holatini yozish vaqtida tekshiradi. Tasdiqlash va bekor qilish bir vaqtda so‘ralsa, faqat bittasi bajariladi.
- Katalog amallarida D1 faol sotuvchi o‘z do‘konidagi mahsulot va variantlarni boshqarayotganini tekshiradi. Sotuvchi tahriri, checkout va bekor qilish qoldiq versiyasini yangilaydi. Eskirgan versiya bilan yuborilgan qoldiq yozuvi rad etiladi. Buyurtma qatorlaridagi nom, variant va narx buyurtma berilgan paytdagi qiymatlarni saqlaydi.
- Mahsulot navbatga yuborilganda nom, variantlar va rasm o‘zgarishlari bloklanadi. Admin qarori uchun 10 daqiqadan yangi sessiya kerak. D1 navbat versiyasi, faol admin roli va mahsulot holatini yozish vaqtida tekshiradi. Qaror, sabab, vaqt va admin identifikatori auditga yoziladi.
- Rasm yuklashda 2 MiB, 4096 × 4096 piksel va JPEG/PNG format chegaralari Worker’da tekshiriladi. Worker javobida aniqlangan MIME turi va `nosniff` ishlatiladi. Bog‘lanmagan va almashtirilgan yuklamalar R2 dan rejalashtirilgan vazifa orqali o‘chiriladi.
- Band qilish muddati checkout vaqtida buyurtmaga yoziladi. Tasdiqlash amali server vaqtini tekshiradi. Rejalashtirilgan bekor qilish qoldiq va buyurtma holatini bitta D1 tranzaksiyasida yangilaydi. Faqat tasdiqlanmagan va muddati o‘tgan buyurtmalar tanlanadi.
- Kargo nomi va kuzatuv raqami faqat buyurtmaga kirish huquqiga ega xaridor va sotuvchiga qaytadi. Sotuvchi ularni jo‘natish vaqtida yozadi. Yetkazilgan holatga o‘tkazish huquqi buyurtmaning xaridoriga beriladi. Kargo qiymatlari DOM matni sifatida ko‘rsatiladi.
- Worker vitrinasida katalog va buyurtma qiymatlari DOM matni sifatida yoziladi. CSP faqat shu origindagi tashqi JavaScript, CSS va rasmlarga ruxsat beradi. Brauzerning `sessionStorage` xotirasida savat va qayta urinish kaliti saqlanadi. Sessiya tokeni `HttpOnly` cookie orqali yuritiladi.

## Maxfiy qiymatlar va muhitlar

`AUTH_RATE_KEY` har bir muhitda mustaqil yaratilgan 32 tasodifiy baytdan iborat hex qiymat. Lokal qiymatlar `backend/.dev.vars` da, staging va production qiymatlari Worker sirlari bo‘limida saqlanadi. Email provayder sirlari faqat email adapteriga beriladi. Lokal DB, `.dev.vars` va `.env` fayllari git ignore ro‘yxatida. Oshkor bo‘lgan kalitni provayderda bekor qiling, almashtiring va ta’sirlangan amallarni tekshiring.

## Ishga tushirishdan oldingi tekshiruvlar

- Staging uchun alohida Worker, D1 va yopiq R2. Alohida Worker domenida faqat auth va API. Email provayderi uchun tasdiqlangan jo‘natuvchi, SPF/DKIM/DMARC va tracking o‘chirilgan havolalar.
- D1 va R2 kirish huquqlarini cheklash. Admin va sotuvchi imtiyozlari, MFA, yozuvga tegishlilik, audit logi va sessiyani tezkor bekor qilishni sinash. Imtiyozli panellar ishga tushguncha email oqimi xaridor hisoblari uchun mo‘ljallangan.
- Trafik, D1 ishlatilishi va email yuborish xarajatlarini stagingda o‘lchash. Chekka tarmoqda abuse limitlari va global email kvotasi, ma’lumot saqlash muddati, tiklash amaliyoti hamda maxfiylik bo‘yicha tekshiruvlarni bajarish.
- Staging va production migratsiyalaridan oldin zaxira olish, D1 asosiy yozuvlaridan sessiya holati o‘qilishini saqlash va production uchun alohida ruxsat olish.
