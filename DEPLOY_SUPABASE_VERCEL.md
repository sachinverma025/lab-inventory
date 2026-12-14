# Lab Inventory ko online chalana (Supabase + Vercel)

Ye guide Sachin ke liye hai. Isme kuch bhi pehle se aana zaroori nahi hai. Har step ek-ek karke likha hai: kahan click karna hai, kya copy karna hai, kahan paste karna hai.

Aakhir mein app ek link pe chalega, jaise `https://lab-inventory-xyz.vercel.app`. Office ke log wo link browser ya phone mein kholke apne username/password se login karenge.

**Time:** pehli baar mein lagbhag 45 se 60 minute.

**Agar kahin atak jao:** ye poori file (`DEPLOY_SUPABASE_VERCEL.md`) Claude (ya kisi bhi AI) ko de do aur bolo "Step X pe atka hoon, ye error aa raha hai" aur error ka screenshot ya text bhi do. Section 13 mein ready-made sawaal hain jo copy karke AI ko bhej sakte ho.

---

## 0. Pehle samjho: kya kahan rahega

```
 Office ke log (browser / phone)
            |
            v
   +------------------+        Vercel: app ka code chalata hai
   |  Vercel          |        (website + API, dono ek saath)
   |  lab-inventory   |
   +------------------+
        |          |
        v          v
 +-------------+  +------------------+
 | Supabase    |  | Supabase Storage |
 | Postgres DB |  | (bucket)         |
 | items, users|  | item photos,     |
 | entries ... |  | backup zip files |
 +-------------+  +------------------+
```

- **GitHub**: code yahan rakha hai (`sachinverma025/lab-inventory`). Ye tumhara hi repo hai.
- **Supabase**: data yahan rehta hai. Database (saare items, stock, users) aur photos/backups.
- **Vercel**: GitHub se code utha ke app ko internet pe chalata hai. Jab bhi GitHub pe naya code aayega, Vercel apne aap naya version chala dega.

App ko 5 settings (environment variables) chahiye, jo tum Vercel mein daaloge:

| Setting ka naam | Kahan se milega | Kya hai |
|---|---|---|
| `LABINV_DATABASE_URL` | Supabase > Connect > Transaction pooler | Database ka address + password |
| `LABINV_SUPABASE_URL` | Supabase > Project Settings > Data API | `https://xxxx.supabase.co` jaisa link |
| `LABINV_SUPABASE_SECRET_KEY` | Supabase > Project Settings > API Keys | `sb_secret_...` se shuru hone wali key |
| `LABINV_SETUP_CODE` | Tum khud banaoge | Pehla admin banate waqt ek baar lagega |
| `CRON_SECRET` | Tum khud banaoge | Roz raat ka auto-backup isse protected hai |

> **Secret ka matlab secret.** Database password, `sb_secret_...` key, setup code aur cron secret kisi ko WhatsApp/email pe mat bhejna, GitHub pe kisi file mein mat daalna, screenshot share karte waqt chhupa dena. Ye sirf Vercel ke settings mein jaate hain.

---

## 1. Ek notepad file kholo

Computer pe **Notepad** kholo aur ye likh lo. Aage jo cheezein milengi, yahan paste karte jaana:

```
DB PASSWORD        =
LABINV_DATABASE_URL =
LABINV_SUPABASE_URL =
LABINV_SUPABASE_SECRET_KEY =
LABINV_SETUP_CODE   =
CRON_SECRET         =
APP LINK            =
```

Kaam khatam hone ke baad is file ko safe jagah rakhna (ya delete kar dena, kyunki sab Vercel mein save ho jayega).

### Random code kaise banaye (setup code, cron secret, DB password ke liye)

Windows pe **Start** dabao, `PowerShell` likho, khol lo. Ye line paste karke Enter dabao:

```powershell
[guid]::NewGuid().ToString('N')
```

Ek 32 letter ka random code aayega (jaise `3f9c1a7e0b2d4c6f8a1e2b3c4d5e6f70`). Har baar chalane pe naya aata hai. Teen baar chalao aur teeno alag-alag jagah notepad mein daal do:

- pehla: `DB PASSWORD`
- doosra: `LABINV_SETUP_CODE`
- teesra: `CRON_SECRET`

> DB password mein sirf letters aur numbers hone chahiye (koi `@ # / : ? %` nahi). Upar wala tarika yahi deta hai, isliye wahi use karo.

---

## 2. Accounts (teen account chahiye)

Teeno ke liye **apna GitHub account** se hi sign in karna sabse aasaan hai.

1. **GitHub**: tumhara account pehle se hai (`sachinverma025`). https://github.com pe login karke rakho.
2. **Supabase**: https://supabase.com kholo > **Start your project** > **Continue with GitHub**. Free plan kaafi hai shuru karne ke liye.
3. **Vercel**: https://vercel.com kholo > **Sign Up** > **Continue with GitHub**. Plan poochhe to Hobby (free) se shuru kar sakte ho.

> **Plan ke baare mein do baatein (khud check karna, ye tumhara faisla hai):**
> - Supabase free plan ka project agar ek hafte tak bilkul use na ho to Supabase usse "pause" kar deta hai. Office mein roz use hoga to ye problem nahi aayegi. Pause ho jaye to Supabase dashboard mein project kholke **Resume project** dabao, data safe rehta hai. Pakka bachna ho to Supabase Pro plan.
> - Vercel ka free (Hobby) plan personal use ke liye bana hai. Office/company ke kaam ke liye unki terms Pro plan maang sakti hain. https://vercel.com/pricing pe padh ke decide karna.

---

## 3. (Optional, par bahut kaam ka) Claude se Supabase aur Vercel connect karo

Isse Claude tumhare Supabase aur Vercel account ko dekh sakta hai aur galti dhundhne mein madad kar sakta hai (jaise "Vercel ke logs dekh ke batao error kya hai").

1. https://claude.ai kholo, login karo.
2. Neeche left mein apne naam pe click > **Settings** > **Connectors**.
3. **Browse connectors** (ya "Add connector") pe click karo.
4. **Supabase** dhundho > **Connect** > Supabase ka login page khulega > login karke **Authorize** dabao.
5. Wapas aake **Vercel** dhundho > **Connect** > Vercel login > **Authorize**.
6. Ab Connectors list mein dono "Connected" dikhne chahiye.

Claude app (phone/desktop) mein bhi yahi Settings > Connectors milta hai.

> Connect karne ke baad bhi Claude ko bolna ki **"koi bhi cheez banane, badalne ya delete karne se pehle mujhse poochhna"**. Section 13 ke prompts mein ye pehle se likha hai.

Ye step skip bhi kar sakte ho. Neeche ke saare steps haath se bhi ho jaate hain.

---

## 4. Supabase project banao

1. https://supabase.com/dashboard kholo.
2. **New project** dabao. (Pehli baar mein ek "organization" banane ko bolega: naam kuch bhi do, jaise `CRPA Lab`, plan Free.)
3. Ye bharo:
   - **Project name**: `lab-inventory`
   - **Database Password**: notepad wala `DB PASSWORD` paste karo. (Isko bhoolna nahi, Supabase baad mein dobara nahi dikhata.)
   - **Region**: **South Asia (Mumbai)** chuno. (India ke liye sabse fast.)
4. **Create new project** dabao. 1-2 minute lagenge, project ready hone do.

> Tables banane ki zaroorat **nahi** hai. App pehli baar khulte hi apne saare tables khud bana leta hai. Storage bucket bhi app khud bana lega.

---

## 5. Supabase se 3 cheezein copy karo

### 5a. Database URL (`LABINV_DATABASE_URL`)

1. Project ke dashboard pe upar **Connect** button dabao.
2. **Connection String** wale tab mein **Transaction pooler** wala section dhundho. (Mode "Transaction", port **6543**.)
3. Wahan ek line hogi, kuch aisi:
   ```
   postgresql://postgres.abcdefghijklmnop:[YOUR-PASSWORD]@aws-1-ap-south-1.pooler.supabase.com:6543/postgres
   ```
4. Copy karke notepad mein `LABINV_DATABASE_URL` ke aage paste karo.
5. Ab usme `[YOUR-PASSWORD]` (square brackets ke saath) hata ke apna `DB PASSWORD` likho. Bracket nahi rehne chahiye.

   Sahi example:
   ```
   postgresql://postgres.abcdefghijklmnop:3f9c1a7e0b2d4c6f8a1e2b3c4d5e6f70@aws-1-ap-south-1.pooler.supabase.com:6543/postgres
   ```

> Dhyaan do: port `6543` hona chahiye (Transaction pooler). "Direct connection" (port 5432, `db.xxxx.supabase.co`) wala Vercel pe nahi chalega.

### 5b. Project URL (`LABINV_SUPABASE_URL`)

1. Left side mein neeche **Project Settings** (gear icon).
2. **Data API** (kuch versions mein "API") kholo.
3. **Project URL** copy karo, jaise `https://abcdefghijklmnop.supabase.co`. Notepad mein daalo.

### 5c. Secret key (`LABINV_SUPABASE_SECRET_KEY`)

1. **Project Settings** > **API Keys**.
2. **Secret keys** wala section. Agar koi key nahi hai to **Create new secret key** (ya "Add new secret key") dabao, naam do `vercel`.
3. Key `sb_secret_...` se shuru hogi. Reveal/copy karke notepad mein daalo.

> Ye key admin jaisi powerful hai. Isse sirf Vercel ke settings mein daalna, kahin aur nahi.
> Agar tumhe sirf purani "service_role" key dikhe (Legacy API Keys tab mein, `eyJ...` se shuru), wo bhi chalegi, par naya `sb_secret_` wala better hai.

---

## 6. Code GitHub pe ready hai ya nahi, check karo

1. https://github.com/sachinverma025/lab-inventory kholo.
2. Files ki list mein ye 4 files dikhni chahiye: `vercel.json`, `main.py`, `requirements.txt`, aur ye guide `DEPLOY_SUPABASE_VERCEL.md`.

Agar ye files nahi dikh rahi, to Praduman se bolo ki Vercel wala update `main` branch pe push kar de. Uske bina aage mat badho.

---

## 7. Vercel pe project import karo

1. https://vercel.com/new kholo.
2. **Import Git Repository** mein `lab-inventory` dikhna chahiye. **Import** dabao.
   - Repo nahi dikh raha? **Adjust GitHub App Permissions** (ya "Configure GitHub App") pe click karo > `lab-inventory` repo ko access do > wapas aao.
3. Configure page pe:
   - **Project Name**: `lab-inventory` (ya kuch bhi, yahi link ka naam banega)
   - **Framework Preset**: **FastAPI** apne aap aana chahiye. Na aaye to dropdown se FastAPI chuno.
   - **Root Directory**: `./` hi rehne do, mat badlo.
   - Build Command / Output Directory: kuch mat chhedo (`vercel.json` mein pehle se set hai).
4. **Environment Variables** wala section kholo. Notepad se ek-ek karke 5 daalo (Key mein naam, Value mein value, phir **Add**):

   | Key | Value |
   |---|---|
   | `LABINV_DATABASE_URL` | step 5a wali line (password ke saath) |
   | `LABINV_SUPABASE_URL` | step 5b ka `https://....supabase.co` |
   | `LABINV_SUPABASE_SECRET_KEY` | step 5c ki `sb_secret_...` key |
   | `LABINV_SETUP_CODE` | notepad wala setup code |
   | `CRON_SECRET` | notepad wala cron secret |

   > Shuru ya aakhir mein galti se space na chala jaye, ye dhyaan rakhna.

5. **Deploy** dabao. 2-4 minute lagenge. Logs chalte dikhenge (frontend build, Python install). Aakhir mein "Congratulations" jaisa screen aayega.
6. **Continue to Dashboard** > upar **Domains** mein jo link hai (jaise `lab-inventory-xyz.vercel.app`) wahi tumhara app ka link hai. Notepad mein `APP LINK` mein daalo.

> Settings deploy ke baad daale ya badle? To Vercel mein **Deployments** tab > sabse upar wale deployment ke `...` menu > **Redeploy**. Settings tabhi lagti hain jab naya deploy hota hai.

---

## 8. Check karo app sahi chal raha hai

Browser mein kholo: `https://<tumhara-link>.vercel.app/api/health`

Aisa kuch dikhna chahiye:

```json
{"status":"ok","version":"2.0.0","database":"postgresql","storage":"supabase","mode":"serverless"}
```

- `database` = `postgresql` aur `storage` = `supabase` hai? Sab sahi hai.
- Kuch aur dikh raha hai ya error? Section 12 dekho.

> Pehli baar khulne mein 10-20 second lag sakte hain, kyunki app us waqt database mein tables bana raha hota hai. Baad mein fast chalega.

---

## 9. Pehla admin banao

1. Ab main link kholo: `https://<tumhara-link>.vercel.app`
2. **Setup** page aayega. Bharo:
   - **Lab name**: jaise `CRPA Lab`
   - **Admin ka naam, username, password**: ye tumhara khud ka login hoga. Password lamba rakhna.
   - **Setup code**: notepad wala `LABINV_SETUP_CODE`.
3. Submit karo. Tum admin ban gaye aur login ho gaye.

> Setup code isliye hai taaki koi aur link pehle khol ke khud admin na ban jaye. Admin ban jaane ke baad setup page dobara nahi khulta.

---

## 10. Office ke logon ko add karo

1. App mein left menu > **Users** (sirf admin ko dikhta hai).
2. **Add user** dabao: naam, username aur role chuno. Temporary password app khud bana deta hai (badalna ho to badal lo).
   - **admin**: sab kuch, users aur settings bhi
   - **manager**: items, BOM, vendors, PO aur import manage karna
   - **operator**: stock issue / receive karna aur 1-click build
   - **viewer**: sirf dekh sakta hai
   (Users page pe upar har role ke saath likha hai ki wo kya kar sakta hai.)
3. **Create user** dabao. Us bande ko app ka link, username aur temporary password do. Pehli login pe app usse apna naya password banane ko bolega.
4. Koi password bhool jaye to Users page pe uske aage **Reset password**.

Phone pe link kholke browser menu se **Add to Home screen** karo, to app ki tarah icon ban jayega.

### Purana data laana ho

Admin login karke **Data** page pe purana Excel ya purana `.db` file import kar sakte ho. Badi file upload fail ho jaye to file ko chhote hisson mein baant ke import karo.

---

## 11. Backups

- **Roz raat ~2 baje (India time)** Vercel apne aap ek backup banata hai (`CRON_SECRET` isi ke liye hai). Ye Supabase Storage mein jaata hai. Purane backups apne aap hat-te rehte hain (aakhri 30 rehte hain).
- Admin **Data** page pe kabhi bhi **Back up now** dabake backup bana sakta hai, aur download bhi kar sakta hai.
- Hafte mein ek baar ek backup **download karke apne computer/Drive pe rakh lo.** Kuch bhi ho jaye, ye tumhara asli bachav hai.
- Backup mein items, entries, BOMs, POs, vendors aur photos hote hain. Users ke passwords nahi hote.

---

## 12. Kuch galat ho to (troubleshooting)

Pehle hamesha `/api/health` kholo. Agar app khud bata raha hai ki kya missing hai, wahi theek karo.

| Kya dikh raha hai | Matlab | Kya karo |
|---|---|---|
| "Lab Inventory is not ready yet" ya `Setup incomplete. In Vercel > Settings > Environment Variables: ...` | Koi setting missing/galat hai. Message mein naam likha hoga. | Vercel > project > **Settings** > **Environment Variables** mein wo setting theek karo, phir **Redeploy**. |
| `Can't prepare the database (...)` | Database URL ya password galat hai. | Step 5a dobara karo. `[YOUR-PASSWORD]` hataya? Bracket bache to nahi? Port 6543 hai? Phir Redeploy. |
| `LABINV_DATABASE_URL must be a Postgres URL on Vercel` | URL `postgresql://` se shuru nahi ho raha. | Supabase wali line hi paste karo. |
| Photo upload / backup pe `401` ya `403` jaisa error | Secret key galat hai ya galat project ki hai. | Step 5c ki key dobara copy karo, dhyan se ki `LABINV_SUPABASE_URL` usi project ka hai. Redeploy. |
| Setup page pe "Wrong setup code" | Setup code match nahi hua. | Vercel ki setting mein jo `LABINV_SETUP_CODE` hai, exactly wahi daalo (copy-paste). |
| Vercel deploy hi fail (laal "Error") | Build mein dikkat. | Vercel > **Deployments** > fail wala deployment > **Build Logs** ka aakhri hissa copy karke AI ko do. |
| App kaafi din baad khola aur nahi chal raha | Supabase free project pause ho gaya hoga. | Supabase dashboard > project > **Resume project**. 1-2 min baad app chalega. |
| Koi page pe error, baaki sab theek | App ke andar ki dikkat. | Vercel > project > **Logs** (Runtime Logs) mein laal line dekho, AI ko do. |

---

## 13. AI ko kya bolna hai (copy-paste prompts)

Claude kholo, **ye poori file attach karo**, phir neeche wala koi prompt bhejo.

**Shuru karne ke liye:**
```
Main Sachin hoon, mujhe coding nahi aati. Ye attached guide follow karke
mujhe Lab Inventory app Supabase + Vercel pe deploy karna hai. Mujhe ek-ek
step karke guide karo, ek baar mein sirf ek step batao, aur jab main "ho gaya"
bolu tab agla step. Hinglish mein samjhao. Kisi bhi account mein koi cheez
banane, badalne, delete karne ya paise wali cheez se pehle mujhse poochho.
```

**Agar Supabase aur Vercel connectors Claude se jude hain (step 3):**
```
Mere Supabase aur Vercel connectors connected hain. Attached guide ke hisaab se
check karo: (1) Supabase mein "lab-inventory" project bana hai ya nahi aur kis
region mein, (2) Vercel mein "lab-inventory" project mein ye 5 environment
variables set hain ya nahi: LABINV_DATABASE_URL, LABINV_SUPABASE_URL,
LABINV_SUPABASE_SECRET_KEY, LABINV_SETUP_CODE, CRON_SECRET (values mat
dikhana, sirf ye batao ki hain ya nahi), (3) aakhri deployment sahi chala ya
fail hua. Kuch bhi badalne se pehle mujhse poochho.
```

**Kahin atak gaye:**
```
Attached guide ka step [number] kar raha tha. Ye dikh raha hai: [error ya
screenshot]. Simple bhasha mein batao kya galat hai aur kya click karun.
```

**Deploy fail hua:**
```
Vercel pe lab-inventory ka deploy fail ho gaya. Ye build log ka aakhri hissa
hai: [paste]. Attached guide dekh ke batao kya theek karna hai.
```
(Vercel connector juda hai to bas bolo: "Vercel pe lab-inventory ka aakhri failed deployment ka build log padh ke batao kya galat hai.")

**App chal raha hai par koi page error de raha hai:**
```
lab-inventory app mein [page ka naam] pe error aa raha hai. Vercel ke runtime
logs dekh ke batao kya hua. Kuch bhi badalne se pehle poochho.
```

> AI ko kabhi bhi apna database password, `sb_secret_` key ya setup code chat mein mat bhejna jab tak bahut zaroori na ho. Uski jagah bolo "value maine Vercel mein daal di hai", AI ko value ki zaroorat nahi hoti.

---

## 14. Aage code update kaise hoga

Praduman (ya koi bhi jiske paas GitHub access hai) jab `main` branch pe naya code push karega, Vercel **apne aap** naya version deploy kar dega. Tumhe kuch nahi karna. Database ka data waise hi rahega, aur naye tables/columns app apne aap bana leta hai.

---

## AI ke liye technical notes (Sachin ko ye padhne ki zaroorat nahi)

- Stack: FastAPI + SQLAlchemy 2 + Alembic (backend in `backend/app`), React + Vite (frontend in `frontend/`, built to `frontend/dist` and served by FastAPI).
- Vercel entrypoint: root `main.py` adds `backend/` to `sys.path` and exposes `app`. `vercel.json` sets `framework: fastapi`, `buildCommand: cd frontend && npm ci && npm run build`, region `bom1`, `maxDuration: 60`, and a daily cron `GET /api/cron/backup` at `30 20 * * *` UTC (02:00 IST). Python version from `.python-version` (3.12); deps from root `requirements.txt` (kept identical to `backend/requirements.txt` by a test).
- On Vercel (`VERCEL` env var present) the app runs in serverless mode: NullPool DB connections, psycopg `prepare_threshold=None` (required by Supabase's transaction pooler on 6543), Alembic migrations run lazily on the first request under a Postgres advisory lock, secure cookies on, no in-process backup thread. Missing/invalid settings return HTTP 503 with a plain-English list (`/api/*` as JSON `detail`).
- `postgres://` and `postgresql://` URLs are rewritten to `postgresql+psycopg://` automatically.
- Photos (`photos/<name>.webp`) and backups (`backups/<name>.zip`) go to Supabase Storage via its REST API in a private bucket `lab-inventory` (created automatically; override with `LABINV_SUPABASE_BUCKET`). Backup downloads are 303 redirects to a 5-minute signed URL. The browser shrinks large photos before upload.
- First admin: `POST /api/auth/setup` requires `setup_code` equal to `LABINV_SETUP_CODE` when that is set. `/api/auth/status` returns `setup_code_required`.
- Cron auth: `Authorization: Bearer <CRON_SECRET>` (Vercel sends it automatically when `CRON_SECRET` is set). The cron skips when the database is empty.
- Health: `GET /api/health` returns `database`, `storage`, `mode`.
- No Supabase Auth or client-side Supabase keys are used: the browser only talks to the FastAPI app, and only the server holds the secret key. Tables live in `public`; after each migration the app enables Row Level Security (no policies) on every table it owns when an `anon` role exists, so Supabase's Data API can't read them. The app connects as the table owner, which RLS doesn't restrict. Supabase's Security Advisor may still list "RLS enabled, no policy" as info; that is intended.
