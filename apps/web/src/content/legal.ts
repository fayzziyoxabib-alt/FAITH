import { FOUNDER } from '@/lib/structured';

/**
 * The full Privacy Policy and Terms of Service. They describe what the code really does: when data
 * handling, payments or hosting change, change these texts in the same commit and move UPDATED.
 * Written in Uzbek, Russian and English; the other languages show the short version from the
 * dictionaries and the English full text. Not yet reviewed by a lawyer (docs/PAYMENTS.md).
 */
export const UPDATED = new Date('2026-12-29T00:00:00+05:00');

/** Where people write about their data. It must be a mailbox somebody reads: Google Play checks for one. */
export const CONTACT_EMAIL: string = FOUNDER.email;
/** The developer's name on FAITH's Google Play page. */
export const PLAY_PUBLISHER = 'Zamon Digital Tech';
/** In a text, this address and CONTACT_EMAIL are shown as links (LegalText). */
export const DELETE_ACCOUNT_URL = 'faithagency.uz/delete-account';

export type LegalLocale = 'uz' | 'ru' | 'en';
type Section = { title: string; body: string[] };
type Doc = Record<LegalLocale, Section[]>;

export const legalLocale = (locale: string): LegalLocale => (locale === 'uz' || locale === 'ru' ? locale : 'en');

export const PRIVACY: Doc = {
  uz: [
    { title: '1. Biz kimmiz', body: [`FAITH platformasini Oʻzbekistondagi FAITH Agency Group jamoasi yuritadi. Bu siyosat FAITH sayti, Windows ilovasi va telefon ilovalariga tegishli. FAITH ilovasini Google Play’da ${PLAY_PUBLISHER} nashr qiladi. Savol yoki talab boʻlsa, ${CONTACT_EMAIL} manziliga, Yordam sahifasi yoki saytdagi yordam chati orqali yozing.`] },
    { title: '2. Qanday maʼlumotlarni yigʻamiz', body: [
      'Siz bergan maʼlumotlar: ism, foydalanuvchi nomi, email, profil, yuklagan fayllaringiz, xabarlaringiz, buyurtmalar va toʻlov cheklari. Parolingiz ochiq koʻrinishda saqlanmaydi, faqat uning qaytarib boʻlmaydigan izi (hash) saqlanadi.',
      'Shaxsni yoki tashkilotni tasdiqlash uchun yuborgan hujjatlaringiz. Ularni faqat tekshiruvchi xodimlar koʻradi.',
      'Texnik maʼlumotlar: IP manzil, brauzer yoki ilova turi, kirish vaqti. Ular akkauntingizni himoya qilish uchun kerak.',
      'Google orqali kirsangiz, Google bizga ismingiz va emailingizni beradi.',
    ] },
    { title: '3. Nima uchun ishlatamiz', body: ['Akkauntni yuritish, xaridlarni yetkazish, toʻlovlarni tasdiqlash, darslar va suhbatlarni oʻtkazish, firibgarlikning oldini olish va qonun talablarini bajarish uchun. Maʼlumotlaringizni sotmaymiz va boshqa kompaniyalarning reklamasi uchun bermaymiz.'] },
    { title: '4. Kim nimani koʻradi', body: [
      'Sotuvchilar ismingizni va faqat oʻz doʻkonidagi xaridlaringizni koʻradi, emailingizni koʻrmaydi. Ish beruvchilar profilingizni rozilik bersangiz koʻradi. Universitet yoki tashkilot kampusiga qoʻshilsangiz, uning masʼul xodimlari oʻqish natijalaringizni koʻradi.',
      'FAITH xodimlari maʼlumotni faqat ish vazifasi uchun ochadi va xodimlarning amallari jurnalga yoziladi.',
    ] },
    { title: '5. Maʼlumotlar qayerda turadi', body: ['FAITH oʻz serverida ishlaydi (Litva, Yevropa Ittifoqi): sayt, server va maʼlumotlar bazasi shu yerda. Fayllar Cloudflare R2da, qoʻngʻiroq va efirlar LiveKit orqali. Sunʼiy intellekt yordamchisi Anthropic (Claude) orqali ishlaydi; u yoqilgan boʻlsa, shaxsni tasdiqlash hujjati dastlabki tekshiruv uchun unga yuborilishi mumkin. Bu xizmatlar maʼlumotlarni faqat FAITH topshirigʻi bilan qayta ishlaydi.'] },
    { title: '6. Qancha vaqt saqlaymiz', body: ['Maʼlumotlar akkauntingiz ochiq turguncha saqlanadi. Tugagan kirish seanslari taxminan bir haftadan, yuborilgan xatlar nusxasi bir oydan keyin oʻchiriladi. Shifrlangan zaxira nusxalar odatda 14 kun turadi. Toʻlov va buxgalteriya yozuvlari qonun talab qilgan muddatgacha saqlanadi.'] },
    { title: '7. Cookie fayllari', body: ['Kirishni eslab qolish, til, valyuta va koʻrinish sozlamalari uchun zarur cookie fayllaridan foydalanamiz. Reklama yoki kuzatuv cookie fayllari yoʻq.'] },
    { title: '8. Himoyalangan kontent', body: ['Pullik darslar va yopiq hamjamiyatlarni himoya qilish uchun ilovalar ekran tasviri va yozuvini cheklaydi. Himoyani chetlab oʻtishga urinish qayd etilishi va akkaunt cheklanishi mumkin. Video ustida ismingiz koʻrinishi mumkin.'] },
    { title: '9. Huquqlaringiz', body: [`Maʼlumotlaringizni koʻrish, tuzatish va akkauntni oʻchirish huquqiga egasiz. Akkauntni Sozlamalar sahifasida oʻchirasiz; qadamlar va email orqali soʻrov: ${DELETE_ACCOUNT_URL}. Shundan keyin shaxsiy maʼlumotlaringiz olib tashlanadi, qonun saqlashni talab qiladigan moliyaviy yozuvlar esa qoladi. Tavsiyalarni ham Sozlamalarda oʻchirib qoʻyish mumkin.`] },
    { title: '10. Oʻzgarishlar', body: ['Siyosat oʻzgarsa, shu sahifadagi sana yangilanadi. Muhim oʻzgarishlar haqida FAITH ichida xabar beramiz.'] },
    { title: '11. Aloqa', body: [`FAITH Agency Group, Oʻzbekiston. Google Play’dagi nashriyotchi: ${PLAY_PUBLISHER}. Shaxsiy maʼlumotlar va FAITH ilovasi boʻyicha email: ${CONTACT_EMAIL}.`] },
  ],
  ru: [
    { title: '1. Кто мы', body: [`Платформой FAITH управляет команда FAITH Agency Group в Узбекистане. Эта политика относится к сайту FAITH, приложению для Windows и мобильным приложениям. Приложение FAITH в Google Play публикует ${PLAY_PUBLISHER}. С вопросами и запросами пишите на ${CONTACT_EMAIL}, через страницу «Помощь» или чат поддержки на сайте.`] },
    { title: '2. Какие данные мы собираем', body: [
      'Данные, которые вы даёте сами: имя, имя пользователя, email, профиль, загруженные файлы, сообщения, заказы и чеки об оплате. Пароль не хранится в открытом виде: хранится только его необратимый отпечаток (хеш).',
      'Документы, которые вы отправляете для подтверждения личности или организации. Их видят только проверяющие сотрудники.',
      'Технические данные: IP-адрес, тип браузера или приложения, время входа. Они нужны для защиты аккаунта.',
      'При входе через Google мы получаем от Google ваше имя и email.',
    ] },
    { title: '3. Зачем мы их используем', body: ['Чтобы вести аккаунт, выдавать покупки, подтверждать оплату, проводить уроки и общение, предотвращать мошенничество и выполнять требования закона. Мы не продаём ваши данные и не передаём их другим компаниям для рекламы.'] },
    { title: '4. Кто что видит', body: [
      'Продавцы видят ваше имя и покупки только в своём магазине, но не видят email. Работодатели видят профиль с вашего согласия. Если вы вступили в кампус университета или организации, её ответственные сотрудники видят ваши учебные результаты.',
      'Сотрудники FAITH открывают данные только по рабочей необходимости, и действия сотрудников записываются в журнал.',
    ] },
    { title: '5. Где хранятся данные', body: ['FAITH работает на собственном сервере (Литва, Евросоюз): сайт, сервер и база данных находятся там. Файлы хранятся в Cloudflare R2, звонки и эфиры идут через LiveKit. ИИ-помощник работает через Anthropic (Claude); если он включён, документ для подтверждения личности может быть отправлен ему для первичной проверки. Эти сервисы обрабатывают данные только по поручению FAITH.'] },
    { title: '6. Сколько мы храним данные', body: ['Данные хранятся, пока открыт ваш аккаунт. Завершённые сеансы входа удаляются примерно через неделю, копии отправленных писем через месяц. Зашифрованные резервные копии обычно хранятся 14 дней. Платёжные и бухгалтерские записи хранятся столько, сколько требует закон.'] },
    { title: '7. Файлы cookie', body: ['Мы используем только необходимые cookie: чтобы помнить вход, язык, валюту и оформление. Рекламных и отслеживающих cookie нет.'] },
    { title: '8. Защищённый контент', body: ['Чтобы защитить платные уроки и закрытые сообщества, приложения ограничивают снимки и запись экрана. Попытка обойти защиту может быть зафиксирована, а аккаунт ограничен. Поверх видео может отображаться ваше имя.'] },
    { title: '9. Ваши права', body: [`Вы можете посмотреть и исправить свои данные и удалить аккаунт. Аккаунт удаляется на странице настроек; шаги и запрос по email: ${DELETE_ACCOUNT_URL}. После этого личные данные убираются, а финансовые записи, которые закон требует хранить, остаются. Рекомендации тоже можно отключить в настройках.`] },
    { title: '10. Изменения', body: ['При изменении политики обновится дата на этой странице. О важных изменениях мы сообщим внутри FAITH.'] },
    { title: '11. Контакты', body: [`FAITH Agency Group, Узбекистан. Издатель в Google Play: ${PLAY_PUBLISHER}. Email по вопросам личных данных и приложения FAITH: ${CONTACT_EMAIL}.`] },
  ],
  en: [
    { title: '1. Who we are', body: [`FAITH is run by the FAITH Agency Group team in Uzbekistan. This policy covers the FAITH website, the Windows app and the phone apps. The FAITH app is published on Google Play by ${PLAY_PUBLISHER}. For questions and requests, write to ${CONTACT_EMAIL}, or use the Help page or the support chat on the site.`] },
    { title: '2. What we collect', body: [
      'What you give us: name, username, email, profile, files you upload, messages, orders and payment receipts. Your password is never stored in readable form, only as an irreversible hash.',
      'Documents you send to verify yourself or an organization. Only the staff who review them can see them.',
      'Technical data: IP address, browser or app type, and sign-in times. We need these to protect your account.',
      'If you sign in with Google, Google gives us your name and email.',
    ] },
    { title: '3. Why we use it', body: ['To run your account, deliver purchases, confirm payments, hold lessons and conversations, prevent fraud and meet legal duties. We do not sell your data or give it to other companies for advertising.'] },
    { title: '4. Who sees what', body: [
      'Sellers see your name and your purchases from their own store, never your email. Employers see your profile if you agree. If you join the campus of a university or organization, its responsible staff see your study results.',
      'FAITH staff open data only when their work requires it, and staff actions are written to a log.',
    ] },
    { title: '5. Where data is kept', body: ['FAITH runs on its own server (Lithuania, European Union): the website, the server and the database are there. Files are kept in Cloudflare R2, calls and broadcasts go through LiveKit. The AI assistant runs on Anthropic (Claude); when it is on, an identity document may be sent to it for a first check. These services handle data only on FAITH\'s instructions.'] },
    { title: '6. How long we keep it', body: ['We keep data while your account is open. Ended sign-in sessions are deleted after about a week, and copies of sent emails after a month. Encrypted backups are usually kept for 14 days. Payment and accounting records are kept for as long as the law requires.'] },
    { title: '7. Cookies', body: ['We use only necessary cookies: to remember your sign-in, language, currency and appearance. There are no advertising or tracking cookies.'] },
    { title: '8. Protected content', body: ['To protect paid lessons and private communities, the apps limit screenshots and screen recording. An attempt to get around this may be recorded and the account restricted. Your name may be shown over a video.'] },
    { title: '9. Your rights', body: [`You can see and correct your data and delete your account. You delete it on the Settings page; the steps, and how to ask by email: ${DELETE_ACCOUNT_URL}. Your personal data is then removed, while financial records that the law requires us to keep stay. You can also turn off recommendations in Settings.`] },
    { title: '10. Changes', body: ['When this policy changes, the date on this page changes. We announce important changes inside FAITH.'] },
    { title: '11. Contact', body: [`FAITH Agency Group, Uzbekistan. Publisher on Google Play: ${PLAY_PUBLISHER}. Email about personal data and the FAITH app: ${CONTACT_EMAIL}.`] },
  ],
};

export const TERMS: Doc = {
  uz: [
    { title: '1. Kelishuv', body: ['FAITH’dan foydalansangiz, shu shartlarga rozi boʻlasiz. Rozi boʻlmasangiz, platformadan foydalanmang. 18 yoshga toʻlmagan boʻlsangiz, ota-onangiz yoki vasiyingiz roziligi kerak.'] },
    { title: '2. Akkaunt', body: ['Toʻgʻri maʼlumot bering va parolingizni hech kimga aytmang. Akkauntingizdagi amallar uchun siz javobgarsiz. Begona kirganini sezsangiz, parolni darhol almashtiring va bizga yozing.'] },
    { title: '3. FAITH nima qiladi', body: ['FAITH xaridorlar, sotuvchilar, ijodkorlar, ish beruvchilar, oʻqituvchilar va dasturchilarni bogʻlaydi. Mahsulot, kurs yoki xizmatning sifati, tavsifi va qonuniyligi uchun uni eʼlon qilgan kishi javobgar.'] },
    { title: '4. Toʻlovlar va komissiya', body: [
      'Toʻlov hozir FAITH koʻrsatgan karta yoki hamyonga, yoki toʻgʻridan-toʻgʻri sotuvchiga oʻtkazma orqali qilinadi. Siz chekni yuklaysiz, toʻlov tekshirilgach mahsulot ochiladi. Soxta chek yuborish akkauntni yopishga sabab boʻladi.',
      'FAITH mos yakunlangan savdolardan 30% komissiya oladi. U chegirmadan keyingi, soliqsiz summadan hisoblanadi. Oʻtkazma xarajatlari alohida. FAITH bank emas va omonat qabul qilmaydi.',
    ] },
    { title: '5. Pulni qaytarish', body: ['Qaytarishni buyurtma sahifasidan soʻraysiz. Soʻrov tasdiqlangach pul qaytariladi, mahsulotga kirish yopiladi va tegishli komissiya bekor qilinadi. Qonun bergan isteʼmolchi huquqlaringiz saqlanib qoladi.'] },
    { title: '6. Sotuvchilar va ijodkorlar', body: ['Faqat oʻzingizga tegishli yoki sotishga huquqingiz bor narsani soting. Mahsulotni rostgoʻy tasvirlang, vaʼda qilinganini yetkazing va oʻz soliqlaringizni toʻlang. Pul yechish soʻrovlarini moliya xodimlari koʻrib chiqadi.'] },
    { title: '7. Taqiqlangan narsalar', body: ['Firibgarlik, oʻgʻirlangan yoki noqonuniy kontent, sharh, savdo yoki koʻrishlar sonini soxtalashtirish, boshqalarni haqorat qilish yoki taʼqib etish, zararli dastur tarqatish, platforma himoyasini buzish va himoyalangan darslarni yozib olish yoki tarqatish taqiqlanadi.'] },
    { title: '8. Kontentga egalik', body: ['Yuklagan kontentingiz sizniki boʻlib qoladi. Siz FAITH’ga uni platformada koʻrsatish va xaridorlarga yetkazish uchun zarur ruxsatni berasiz. Xarid qilganda siz mahsulotning litsenziyasida yozilgan huquqlarni olasiz, mualliflikni emas.'] },
    { title: '9. Cheklash va yopish', body: ['Shartlar buzilsa, kontentni olib tashlashimiz, akkauntni cheklashimiz yoki yopishimiz mumkin. Qarorga rozi boʻlmasangiz, yordam xizmatiga yozing: uni odam qayta koʻrib chiqadi. Akkauntni istalgan payt oʻzingiz ham oʻchira olasiz.'] },
    { title: '10. Javobgarlik', body: ['Platformani uzluksiz va xatosiz saqlashga harakat qilamiz, lekin toʻliq kafolat bera olmaymiz. Qonun ruxsat bergan doirada FAITH bilvosita zarar uchun javob bermaydi.'] },
    { title: '11. Qonun va nizolar', body: ['Bu shartlarga Oʻzbekiston Respublikasi qonunlari qoʻllanadi. Nizoni avval yordam xizmati orqali hal qilishga harakat qilamiz, kelisha olmasak, uni sud koʻradi.'] },
    { title: '12. Oʻzgarishlar', body: ['Shartlar oʻzgarsa, shu sahifadagi sana yangilanadi va muhim oʻzgarishlar haqida FAITH ichida xabar beramiz.'] },
  ],
  ru: [
    { title: '1. Соглашение', body: ['Пользуясь FAITH, вы соглашаетесь с этими условиями. Если вы не согласны, не пользуйтесь платформой. Если вам нет 18 лет, нужно согласие родителя или опекуна.'] },
    { title: '2. Аккаунт', body: ['Указывайте верные данные и никому не сообщайте пароль. Вы отвечаете за действия в своём аккаунте. Если заметили чужой вход, сразу смените пароль и напишите нам.'] },
    { title: '3. Что делает FAITH', body: ['FAITH связывает покупателей, продавцов, авторов, работодателей, преподавателей и разработчиков. За качество, описание и законность товара, курса или услуги отвечает тот, кто их опубликовал.'] },
    { title: '4. Оплата и комиссия', body: [
      'Сейчас оплата проходит переводом на карту или кошелёк, указанные FAITH, либо напрямую продавцу. Вы загружаете чек, и после проверки товар открывается. За поддельный чек аккаунт закрывается.',
      'FAITH берёт 30% комиссии с завершённых продаж, к которым она применяется. Она считается от суммы после скидок и без налогов. Расходы на перевод оплачиваются отдельно. FAITH не является банком и не принимает вклады.',
    ] },
    { title: '5. Возврат денег', body: ['Возврат запрашивается на странице заказа. После одобрения деньги возвращаются, доступ к товару закрывается, а соответствующая комиссия отменяется. Ваши права потребителя по закону сохраняются.'] },
    { title: '6. Продавцам и авторам', body: ['Продавайте только то, что принадлежит вам или что вы вправе продавать. Описывайте товар честно, выполняйте обещанное и платите свои налоги. Запросы на выплату рассматривают сотрудники финансового отдела.'] },
    { title: '7. Что запрещено', body: ['Мошенничество, украденный или незаконный контент, накрутка отзывов, продаж или просмотров, оскорбления и преследование, вредоносные программы, взлом защиты платформы, запись и распространение защищённых уроков.'] },
    { title: '8. Права на контент', body: ['Загруженный контент остаётся вашим. Вы даёте FAITH разрешение, необходимое, чтобы показывать его на платформе и передавать покупателям. При покупке вы получаете права, указанные в лицензии товара, а не авторство.'] },
    { title: '9. Ограничение и закрытие', body: ['При нарушении условий мы можем убрать контент, ограничить или закрыть аккаунт. Если вы не согласны с решением, напишите в поддержку: его пересмотрит человек. Вы и сами можете удалить аккаунт в любой момент.'] },
    { title: '10. Ответственность', body: ['Мы стараемся, чтобы платформа работала без перерывов и ошибок, но не можем полностью это гарантировать. В пределах, разрешённых законом, FAITH не отвечает за косвенные убытки.'] },
    { title: '11. Право и споры', body: ['К этим условиям применяется право Республики Узбекистан. Сначала мы стараемся решить спор через службу поддержки, а если договориться не удалось, его рассматривает суд.'] },
    { title: '12. Изменения', body: ['При изменении условий обновится дата на этой странице, а о важных изменениях мы сообщим внутри FAITH.'] },
  ],
  en: [
    { title: '1. Agreement', body: ['By using FAITH you agree to these terms. If you do not agree, do not use the platform. If you are under 18, you need the consent of a parent or guardian.'] },
    { title: '2. Your account', body: ['Give correct details and keep your password to yourself. You are responsible for what happens in your account. If you notice someone else signing in, change your password at once and write to us.'] },
    { title: '3. What FAITH does', body: ['FAITH connects buyers, sellers, creators, employers, teachers and developers. The person who publishes a product, course or service is responsible for its quality, description and legality.'] },
    { title: '4. Payments and commission', body: [
      'Payment is currently made by transfer to a card or wallet shown by FAITH, or directly to the seller. You upload the receipt, and the product opens once the payment is checked. Sending a fake receipt leads to account closure.',
      'FAITH charges a 30% commission on eligible completed sales, calculated after discounts and before tax. Transfer costs are separate. FAITH is not a bank and does not take deposits.',
    ] },
    { title: '5. Refunds', body: ['You request a refund from the order page. Once it is approved, the money is returned, access to the product ends and the matching commission is reversed. Your rights as a consumer under the law are not affected.'] },
    { title: '6. Sellers and creators', body: ['Sell only what is yours or what you have the right to sell. Describe it honestly, deliver what you promise and pay your own taxes. Finance staff review payout requests.'] },
    { title: '7. What is not allowed', body: ['Fraud, stolen or illegal content, faking reviews, sales or views, insulting or harassing others, spreading malware, breaking the platform’s protection, and recording or sharing protected lessons.'] },
    { title: '8. Ownership of content', body: ['What you upload stays yours. You give FAITH the permission it needs to show it on the platform and deliver it to buyers. When you buy something, you receive the rights written in its licence, not authorship.'] },
    { title: '9. Restriction and closure', body: ['If these terms are broken, we may remove content, or restrict or close the account. If you disagree with a decision, write to support and a person will review it. You can also delete your account yourself at any time.'] },
    { title: '10. Liability', body: ['We work to keep the platform running without interruption or error, but we cannot fully guarantee it. As far as the law allows, FAITH is not liable for indirect losses.'] },
    { title: '11. Law and disputes', body: ['The law of the Republic of Uzbekistan applies to these terms. We first try to settle a dispute through support; if that fails, a court decides it.'] },
    { title: '12. Changes', body: ['When these terms change, the date on this page changes, and we announce important changes inside FAITH.'] },
  ],
};

/** `steps` are numbered; `body` is read as a list of points when there is more than one. */
export type DeletionSection = { title: string; steps?: string[]; body?: string[] };

/**
 * How an account is deleted, for people and for Google Play, which asks for this page. It says what
 * AuthService.deleteAccount really does: change them together. The button names are those of the
 * app (its Profile page) and of the website's settings.
 */
export const DELETE_ACCOUNT: Record<LegalLocale, { intro: string[]; sections: DeletionSection[] }> = {
  uz: {
    intro: ['Bu sahifa FAITH ilovasi va faithagency.uz saytidagi hisobga tegishli.', `Google Play’dagi ishlab chiquvchi: ${PLAY_PUBLISHER}.`],
    sections: [
      { title: 'Ilovada oʻchirish', steps: ['FAITH ilovasini oching va hisobingizga kiring.', 'Profil boʻlimini oching.', 'Eng pastdagi «Hisobni oʻchirish» ni bosing.', 'Soʻralsa parolni kiriting va «Butunlay oʻchirish» ni tasdiqlang.'] },
      { title: 'Saytda oʻchirish', steps: ['faithagency.uz saytida hisobingizga kiring.', 'Sozlamalar sahifasini oching.', 'Eng pastdagi «Akkauntimni oʻchirish» ni bosing, parolni kiriting va tasdiqlang. Google yoki Apple orqali kirgan boʻlsangiz, qayta kirish soʻralishi mumkin.'] },
      { title: 'Hisobga kira olmasangiz', body: [`${CONTACT_EMAIL} manziliga hisobingizdagi emaildan «Hisobni oʻchirish» deb yozing. Ilova kerak emas.`] },
      { title: 'Nima oʻchadi', body: [
        'Hisob va shaxsiy maʼlumotlar: ism, email, parol, profil va shaxsni tasdiqlash hujjatlari.',
        'Postlar, izohlar, guruh chatlaridagi xabarlar va videolar FAITHʼdan olib tashlanadi, ularni hech kim koʻrmaydi.',
        'Sotuvdagi mahsulot, xizmat va vakansiyalaringiz yopiladi.',
        'Buni qaytarib boʻlmaydi. Koʻrib chiqilayotgan pul yechish soʻrovi boʻlsa, avval u yakunlanishi kerak.',
      ] },
      { title: 'Nima qoladi va qancha muddat', body: [
        'Toʻlov va buxgalteriya yozuvlari: qonun talab qilgan muddatgacha.',
        'Shifrlangan zaxira nusxalar: odatda 14 kun.',
        'Boshqalarga yuborgan shaxsiy xabarlaringiz, mahsulot sharhlaringiz va siz yaratgan kurslar: ismingizsiz, oʻsha suhbat, mahsulot yoki kurs turguncha.',
        'Olib tashlangan post, izoh va videolarning yopiq nusxasi: soʻrovingizgacha. Uni ham oʻchirish uchun yuqoridagi emailga yozing.',
      ] },
    ],
  },
  ru: {
    intro: ['Эта страница относится к аккаунту в приложении FAITH и на сайте faithagency.uz.', `Разработчик в Google Play: ${PLAY_PUBLISHER}.`],
    sections: [
      { title: 'Удаление в приложении', steps: ['Откройте приложение FAITH и войдите в аккаунт.', 'Откройте раздел «Профиль».', 'Нажмите «Удалить аккаунт» в самом низу.', 'Если потребуется, введите пароль и подтвердите: «Удалить навсегда».'] },
      { title: 'Удаление на сайте', steps: ['Войдите в аккаунт на faithagency.uz.', 'Откройте страницу «Настройки».', 'Внизу нажмите «Удалить мой аккаунт», введите пароль и подтвердите. Если вы входили через Google или Apple, сайт может попросить войти ещё раз.'] },
      { title: 'Если не можете войти', body: [`Напишите на ${CONTACT_EMAIL} с адреса, указанного в аккаунте, с темой «Удалить аккаунт». Приложение для этого не нужно.`] },
      { title: 'Что удаляется', body: [
        'Аккаунт и личные данные: имя, email, пароль, профиль и документы для подтверждения личности.',
        'Посты, комментарии, сообщения в групповых чатах и видео убираются из FAITH, их больше никто не видит.',
        'Ваши товары, услуги и вакансии снимаются с публикации.',
        'Отменить это нельзя. Если есть запрос на выплату на рассмотрении, сначала он должен быть завершён.',
      ] },
      { title: 'Что остаётся и на какой срок', body: [
        'Платёжные и бухгалтерские записи: столько, сколько требует закон.',
        'Зашифрованные резервные копии: обычно 14 дней.',
        'Личные сообщения другим людям, отзывы о товарах и созданные вами курсы: без вашего имени, пока существует переписка, товар или курс.',
        'Закрытая копия убранных постов, комментариев и видео: до вашего запроса. Чтобы удалить и её, напишите на email выше.',
      ] },
    ],
  },
  en: {
    intro: ['This page covers accounts in the FAITH app and on faithagency.uz.', `Developer on Google Play: ${PLAY_PUBLISHER}.`],
    sections: [
      { title: 'In the app', steps: ['Open FAITH and sign in.', 'Open Profile.', 'Tap “Delete account” at the bottom.', 'Enter your password if asked and confirm “Delete for good”.'] },
      { title: 'On the website', steps: ['Sign in at faithagency.uz.', 'Open Settings.', 'At the bottom, press “Delete my account”, enter your password and confirm. If you signed in with Google or Apple, you may be asked to sign in again.'] },
      { title: 'If you cannot sign in', body: [`Email ${CONTACT_EMAIL} from your account’s address with the subject “Delete account”. You do not need the app.`] },
      { title: 'What is deleted', body: [
        'Your account and personal data: name, email, password, profile and identity documents.',
        'Posts, comments, group chat messages and videos are taken off FAITH, and nobody can see them any more.',
        'Products, services and jobs you offered are closed.',
        'This cannot be undone. If a payout request is under review, it has to be finished first.',
      ] },
      { title: 'What is kept, and for how long', body: [
        'Payment and accounting records: for as long as the law requires.',
        'Encrypted backups: usually 14 days.',
        'Private messages you sent to others, product reviews and courses you made: without your name, for as long as that conversation, product or course exists.',
        'A closed copy of the posts, comments and videos taken down: until you ask. To have it erased too, write to the email above.',
      ] },
    ],
  },
};
