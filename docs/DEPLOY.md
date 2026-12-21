# Serverga chiqarish (CI/CD)

`main` ga push qilinganda `.github/workflows/deploy.yml` FAITH'ni https://faithagency.uz ga chiqaradi.
Faqat `.md` fayllar yoki `docs/` o'zgarsa yoki commit bo'sh bo'lsa, ishlamaydi. Qo'lda ishga tushirish: **Actions → Deploy → Run workflow**.

## Qanday ishlaydi

1. Server `GH_TOKEN` bilan aynan shu commitni clone qiladi (`/opt/faith/repo`).
2. `ENV_FILE` tekshiriladi. Xato bo'lsa, nima noto'g'riligi yoziladi, qiymatlar ko'rsatilmaydi.
3. Docker image yig'iladi. Eski versiya bu vaqtda ishlab turadi.
4. Yangi konteynerlar eskisining yonida ko'tariladi (blue / green), migratsiyalar bajariladi.
5. API, sayt va bosh sahifa sog'lom bo'lsa, nginx yangisiga o'tadi, keyin eskisi to'xtatiladi.
6. Istalgan qadam xato bersa, yangisi o'chiriladi va eski versiya ishlayveradi.

SSL sertifikat birinchi deployda Let's Encrypt'dan olinadi va o'zi yangilanadi.

| Qism | Vazifasi |
|---|---|
| Serverning o'z nginx'i | 80 va 443 port, HTTPS, chat WebSocket |
| `faith-db` konteyneri | PostgreSQL 18, tashqariga yopiq |
| `faith-blue-*` yoki `faith-green-*` | API (worker bilan) va sayt, faqat `127.0.0.1` da: 18401 va 18301 yoki 18402 va 18302 |
| `/etc/cron.d/faith-certificate` | Har dushanba sertifikatni tekshirish va yangilash |

## Domen ochilguncha: sinov rejimi

Sayt birinchi marta ochilmaguncha har deploy **sinov** bo'ladi va domen yo'qligi xato hisoblanmaydi:

- konteynerlar serverda ishga tushadi va tekshiriladi, lekin faqat server ichida ochiq;
- baza alohida (`faith-trial-db`): R2'dagi oxirgi zaxiraning nusxasi. Eski saytga, zaxiralarga va
  qo'ng'iroqlarga ta'siri yo'q;
- nginx'ga umuman tegilmaydi.

**Saytni ochish** (bir marta): domen server IP'siga olib borganda eski saytda yangi zaxira oling, Render'dagi
`faith-api` ni to'xtating, keyin **Actions → Deploy → Run workflow** da **go live** katagini belgilab ishga
tushiring. Sertifikat olinadi, haqiqiy baza oxirgi zaxiradan to'ladi, sinov nusxasi o'chiriladi. Shundan
keyingi har bir push o'zi saytga chiqadi.

## Serverdagi boshqa saytlar

nginx boshqa saytlar bilan umumiy. FAITH unga bitta fayl qo'shadi: `zz-faith.conf` (`sites-enabled` yoki
`conf.d` ichida). Boshqa saytlarning fayllariga tegmaydi. Har safar avval `nginx -t` butun sozlamani
tekshiradi, keyin nginx `reload` qilinadi, `restart` emas. Tekshiruv o'tmasa, fayl avvalgi holiga qaytadi.
Bo'sh xotira 3 GB dan (swap bilan) yoki disk 8 GB dan kam bo'lsa, build boshlanmaydi: aks holda boshqa
saytlar ham sekinlashishi yoki to'xtashi mumkin.

## Birinchi marta sozlash

1. **Server:** Ubuntu 22.04 yoki 24.04, kamida 4 GB RAM (8 GB yaxshiroq), 40 GB disk. 22, 80 va 443
   portlar ochiq bo'lsin. 80 va 443 da nginx turgan bo'lsa, u bilan birga ishlaydi. Docker yoki nginx
   bo'lmasa, deploy o'zi o'rnatadi.
2. **DNS:** `faithagency.uz` va `www` uchun A yozuvi, qiymati server IP manzili.
3. **SSH kalit:** o'z kompyuteringizda alohida kalit yarating (parolsiz) va ochiq qismini serverga qo'shing:
   ```
   ssh-keygen -t ed25519 -f faith_deploy -N ""
   ssh-copy-id -i faith_deploy.pub root@SERVER_IP
   ```
4. **GitHub → Settings → Secrets and variables → Actions → New repository secret:**

   | Nomi | Qiymati |
   |---|---|
   | `SSH_HOST` | Server IP manzili |
   | `SSH_USER` | `root` yoki parolsiz `sudo` huquqi bor foydalanuvchi |
   | `SSH_KEY` | `faith_deploy` faylining to'liq matni (`.pub` emas) |
   | `GH_TOKEN` | Pastga qarang |
   | `ENV_FILE` | To'ldirilgan `.env` ning to'liq matni |
   | `SSH_KNOWN_HOSTS` | Ixtiyoriy, tavsiya etiladi: `ssh-keyscan SERVER_IP` natijasi |

   SSH porti 22 bo'lmasa, **Variables** bo'limida `SSH_PORT` qo'shing.
5. **GH_TOKEN:** repo egasi bo'lgan hisobdan oching (boshqa hisobning tokeni private reponi o'qiy olmaydi): GitHub → Settings → Developer settings → Fine-grained tokens. Repository access: faqat
   `FAITH`. Permissions: **Contents: Read-only**. Muddati tugasa, deploy to'xtaydi: yangisini qo'yish kerak.
6. **ENV_FILE:** `infrastructure/deploy/env.production.example` ni to'ldiring. Kompyuterdagi `.env` to'g'ri
   kelmaydi: unda lokal baza va sinov to'lovi yozilgan, deploy uni qabul qilmaydi.
7. **Google Cloud Console:** `https://faithagency.uz/api/v1/auth/oauth/google/callback` manzilini qo'shing.

## Ma'lumotlarni ko'chirish

Yangi baza bo'sh bo'lsa va `ENV_FILE` da R2 kalitlari hamda Render'dagi `APP_ENCRYPTION_KEY` tursa, **go live**
deployi R2'dagi **eng oxirgi zaxirani** o'zi tiklaydi. Undan keyingi yozuvlar yo'qolmasligi uchun:

1. Eski saytda **Admin → Sozlamalar → Zaxira** bo'limida yangi zaxira oling.
2. Render'dagi `faith-api` ni darhol to'xtating (Suspend).
3. Deployni **go live** katagi bilan ishga tushiring.

Render va yangi server bir vaqtda ishlamasin: odamlar ikki xil bazaga yozadi va ikkalasi zaxirani bitta
R2 papkasiga qo'yadi.

## Foydali buyruqlar (serverda)

```
docker ps                                            # nimalar ishlayapti
cat /opt/faith/current                               # blue yoki green
docker logs -f --tail 100 faith-green-api-1          # API jurnali
docker exec -it faith-db psql -U faith faith         # baza
```

- **Orqaga qaytish:** `git revert <commit>` va push. Baza migratsiyasi orqaga qaytmaydi.
- **`.env` ni o'zgartirish:** `ENV_FILE` secretini yangilang va deployni qo'lda ishga tushiring.
- **Baza paroli:** faqat birinchi ishga tushishda o'rnatiladi. Keyin o'zgartirsangiz, avval bazaning o'zida
  `ALTER USER` bilan o'zgartiring.
- **Baza va fayllar** `faith_pgdata` va `faith_storage` volume'larida. Ularni o'chirmang.
