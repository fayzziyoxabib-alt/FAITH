# Jonli aloqa: sozlash va ishlatish

Chat, ovozli xonalar, uchrashuvlar va jonli efir qanday ishlaydi, qanday yoqiladi va qanday
kengaytiriladi.

## Qanday ishlaydi

- **Chat, "yozmoqda…", onlayn holat, bildirishnomalar** — FAITH API'ning o'z WebSocket'i
  (`/v1/realtime`). Qo'shimcha xizmat yoki pul talab qilmaydi; Render'da hozir ishlaydi.
- **Video va ovoz** (uchrashuvlar, ovozli xonalar, efir) — **LiveKit** media-serveri. API faqat kim
  qaysi xonaga kira olishini hal qiladi va 6 soatlik token beradi; video API orqali o'tmaydi.
  Brauzerlar to'g'ridan-to'g'ri LiveKit'ga ulanadi.
- Kalit qo'yilmaguncha qo'ng'iroq sahifalari "Qo'ng'iroqlar hali yoqilmagan" deydi, chat esa
  ishlayveradi.

## 1. LiveKit Cloud'ni yoqish (bepul, karta kerak emas)

1. https://cloud.livekit.io saytida ro'yxatdan o'ting (Google bilan kirsa bo'ladi).
2. Yangi loyiha (project) oching, masalan `faith`.
3. **Settings → Keys** bo'limida **Create key** bosing. Uchta qiymat chiqadi:
   - `LIVEKIT_URL` — `wss://faith-xxxxxxxx.livekit.cloud` ko'rinishida;
   - `LIVEKIT_API_KEY` — `API...` bilan boshlanadi;
   - `LIVEKIT_API_SECRET` — uzun maxfiy satr. Uni hech kimga bermang va chatga yozmang.
4. Render → `faith-api` → **Environment** → **Add Environment Variable**: shu uchta qiymatni
   qo'shing va **Save, rebuild and deploy** bosing.
5. Tekshirish: `https://faith-api-mpch.onrender.com/v1/health` javobida `"media":"livekit"` chiqadi.

Vercel'ga hech narsa qo'shish shart emas: sayt `*.livekit.cloud` manzillariga ruxsat beradi.

**Bepul tarif chegarasi** (Build): oyiga ~5000 qatnashuvchi-daqiqa, bir vaqtda 100 kishi. Limit tugasa
yangi ulanishlar rad etiladi, **pul yechilmaydi**. Masalan, 10 kishilik 1 soatlik uchrashuv = 600
daqiqa. Ko'proq kerak bo'lsa — pullik tarif yoki o'z serveringiz (pastda).

## 2. O'z serveringiz (AWS) — keyinroq, trafik ko'payganda

LiveKit ochiq kodli; o'z serveringizda daqiqa limiti yo'q, faqat server narxi.

1. AWS Lightsail'da Ubuntu 22.04 server oching: kamida 2 vCPU / 4 GB (oyiga ~$20–24, trafik narx
   ichida). Oddiy EC2'da chiquvchi trafik qimmat (~$0.09/GB), video uchun Lightsail ma'qul.
2. Domen yoki subdomen kerak, masalan `media.sizningdomen.uz` → server IP (A yozuvi).
3. Firewall'da oching: TCP 80, 443, 7881; UDP 3478, 50000–60000.
4. Serverda: `docker run --rm -it -v$PWD:/output livekit/generate` — savollarga javob bering
   (domen, Caddy bilan SSL). U `docker-compose.yaml` va kalitlarni yaratadi; `docker compose up -d`.
5. Render'da `LIVEKIT_URL=wss://media.sizningdomen.uz` va yangi kalitlarni qo'ying.
6. Vercel → Settings → Environment Variables: `MEDIA_ORIGIN=wss://media.sizningdomen.uz https://media.sizningdomen.uz`
   qo'shib, saytni qayta deploy qiling (Content-Security-Policy shu manzilga ruxsat beradi).

Kod o'zgarmaydi: LiveKit Cloud va o'z server bir xil ishlaydi.

## 3. Xususiyatlar va manzillar

| Nima | Qayerda |
|---|---|
| Hamjamiyat makoni (Discord kabi) | `/space/<slug>`; hamjamiyat sahifasidagi "Chat va ovozli xonalar" tugmasi |
| Uchrashuvlar ro'yxati, yangi uchrashuv | `/app/meetings` (chap menyu: Uchrashuvlar) |
| Uchrashuvga kirish | `/meet/abc-defg-hij` — havolani yuborasiz |
| Efirlarim, yangi efir | `/app/creator/live` (ijodkor menyusi: Jonli efir) |
| Studiya (efir boshqaruvi) | `/studio/<id>` |
| Efirni tomosha qilish | `/live/<id>`; hozir jonli efirlar: `/live` |
| Shaxsiy xabardan video qo'ng'iroq | `/app/messages/<id>` → "Video qo'ng'iroq qilish" |

### Yozib olish (48 soat)
Efir (sukut bo'yicha) va kampus ustozining uchrashuvi LiveKit Egress orqali to'g'ridan-to'g'ri R2'ga yoziladi:
`private/recordings/<token>.mp4`. `STORAGE_DRIVER=s3` shart, lokal diskda yozuv o'chiq. Holat har 5 daqiqada
tekshiriladi; tugaganiga 48 soat bo'lgach `RecordingsService.sweep` fayl, yozuv, efir (chati bilan) va
uchrashuvni o'chiradi. Havola: `/recordings/<token>`, kirgan foydalanuvchi uchun. Bepul Build tarifi: oyiga
60 daqiqa, bir vaqtda 2 ta yozuv; tugasa yozuv boshlanmaydi, efir davom etadi va xostga xabar boradi.

## 4. Xavfsizlik

- WebSocket faqat `WEB_ORIGIN`dan ochiladi; birinchi xabar — bir daqiqalik HMAC chipta
  (`APP_ENCRYPTION_KEY`dan), manzilda token yo'q. Bitta IP'dan 40 tadan ortiq ulanish yo'q.
- Har bir obuna (kanal, hamjamiyat, suhbat, efir) bazadan tekshiriladi. Har 5 daqiqada sessiyalar
  va a'zoliklar qayta tekshiriladi; ban berilgan odam darhol uziladi.
- Media-tokenlar: xona, ism va rol server tomonidan yoziladi; qatnashuvchi ularni o'zgartira olmaydi.
  Efir tomoshabini hech narsa yubora olmaydi (faqat ko'radi) va boshqalarga ko'rinmaydi.
- Chat: 5 xabar / 5 soniya; efir chati: 5 xabar / 10 soniya; reaksiyalar: soniyasiga 4 ta.
- OBS kaliti bazada AES-256-GCM bilan shifrlangan.

## 5. Kengaytirish

- **API bir nechta nusxa** bo'lsa (Render'da instance soni > 1), WebSocket hodisalari nusxalar
  orasida Redis orqali tarqatilishi kerak (`apps/api/src/realtime/hub.ts`, `publish`).
- **Efirni yozib olish**: LiveKit Egress → R2 (`S3_*` sozlamalari bor); keyingi bosqich.
- **Kompyuter ilovasi** (FAITH-Desktop): kamera va mikrofon ishlaydi; ekran ulashish uchun
  Electron'da `session.setDisplayMediaRequestHandler` qo'shilgan yangi versiya kerak.

## 6. Lokal sinov

```bash
# LiveKit server (Windows): https://github.com/livekit/livekit/releases
livekit-server --dev --bind 127.0.0.1
```

API'ga: `MEDIA_PROVIDER=livekit LIVEKIT_URL=ws://127.0.0.1:7880 LIVEKIT_API_KEY=devkey LIVEKIT_API_SECRET=secret`.
API testlari soxta media-server bilan ishlaydi (`MEDIA_PROVIDER=fake`): `pnpm test:api`.
