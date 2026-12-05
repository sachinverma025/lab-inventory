# Lab Inventory 2.0

Electronics/RF lab ke liye multi-user inventory, BOM aur 1-click build manager.
Ye [sachinverma025/lab-inventory](https://github.com/sachinverma025/lab-inventory) (Tkinter/Bottle desktop app) ka poora rebuild hai: wahi saare features, ab browser mein, login ke saath, poori team ek saath use kar sakti hai.

---

## Kya kya hai

| Area | Features |
|---|---|
| **Items** | Auto item code (`CON-SMA-001`: category, prefix, number jo kabhi reuse nahi hota), photo (Add/Edit form mein hi: upload, phone camera, ya Ctrl+V paste), min stock, location, price, retire/restore. List mein category, status aur BOM filter, aur har row pe +IN / -OUT / Edit / Label / Retire |
| **Stock** | IN/OUT entries, project/CRPA, party, vendor, "stock after" preview, filters, pagination, CSV |
| **BOM / Build** | Har project ka BOM (NR4, NR4+4, NR8 pehle se bane hote hain, aur jitne chaho add karo), planned qty, *can make* count, 1-click build (sab parts ek saath OUT, ya kuch nahi), build undo (BOM page ya Stock entries se), BOM clone, print |
| **Shortage → PO** | Shortage list: *To buy = planned BOM need + minimum stock − current stock*, har item ke saath reason (BOM plan / Below minimum). Jo already open PO mein hai wo minus hota hai, aur ek click mein sirf baaki qty ka draft PO banta hai. Partial receive (har line ki qty aur rate), receive karte hi stock IN |
| **Vendors** | Vendor list, PO aur IN entries se linked |
| **Labels** | A4 sticker sheet (3×8) ya thermal 50×25mm, har label pe QR. A4 label pe category, unit, part no. aur kis BOM mein lagta hai, ye bhi. Phone se scan karo, item page khul jaata hai |
| **Scan** | App ke andar camera scanner (Android Chrome), ya code type karo |
| **Data** | Excel/CSV export, Excel import (pehle dry-run check), **purane app ka data import** (`lab_inventory.db` ya poora `data` folder zip with photos) |
| **Backup** | Auto backup har 24 ghante, manual backup, download, restore (restore se pehle safety backup apne aap banta hai) |
| **Users** | Login, 4 roles, lockout, temporary password + forced change, "kahan-kahan signed in ho" list, audit log (kisne kya kab badla) |
| **UI** | Dark mode, mobile-friendly (bottom tab bar), Ctrl+K search, print-friendly pages, dates `dd-mm-yy` mein, phone/PC pe "Install app" (home screen icon) |
| **Dashboard** | Low stock / out of stock alerts, har alert pe seedha +IN button |

### Roles

| Role | Kya kar sakta hai |
|---|---|
| `viewer` | Sirf dekh sakta hai |
| `operator` | IN/OUT entries, build, PO receive |
| `manager` | Upar ka sab + items, BOMs, vendors, POs, coding, import, entries delete, stock negative mein le jaana |
| `admin` | Sab kuch + users, settings, backups/restore, audit log |

---

## Purane app mein kya fix hua

| Purani problem | Ab |
|---|---|
| Koi login nahi, localhost API pe koi bhi request maar sakta tha | Login, roles, session cookie (httpOnly), CSRF token + Origin check, argon2 passwords, lockout |
| Build ya PO receive beech mein fail ho to aadha stock kat jaata tha | Har request ek database transaction: ya poora hoga ya kuch nahi. Postgres pe row lock (`FOR UPDATE`), to do log ek saath build karein to bhi stock galat nahi hoga |
| PO number `MAX(id)+1` se, do log ek saath banaye to same number | PO number pe unique constraint, takkar ho to apne aap agla number (retry) |
| `/api/import` server ka koi bhi path padh sakta tha | Sirf upload hui file, size limit, `defusedxml` se safe Excel parsing |
| Vendors/PO ka API tha par UI nahi | Poora Vendors aur Purchase Orders UI |
| QR library thi par labels pe QR nahi aata tha | Har label pe QR, local generate hota hai (koi internet nahi chahiye) |
| BOM qty items table ke columns mein (`qty_nr4`, `qty_nr8`), naya project = code change | BOM alag table mein, jitne chaho utne projects |
| Sirf Windows launcher | Windows launcher abhi bhi hai (ek click, offline), aur Docker bhi: Linux/Mac/Windows/koi bhi VPS |
| `entered_by` ek dropdown se, koi bhi kisi ka naam chun sakta tha | Entry pe login user ka naam apne aap lagta hai |
| Photos bina check ke save | Pillow se re-encode (WebP), size limit, sirf real images |
| CSV export mein `=HYPERLINK(...)` jaisa formula Excel mein chal jaata | Formula cells `'` se escape |
| Shortage se PO banao to jo pehle se order ho chuka wo bhi dobara order ho jaata | Sirf "still to order" qty ka PO, sab covered ho to PO banta hi nahi |

---

## Architecture (aur kyun ye choices)

```
Browser (React SPA)  ──HTTPS──>  [Caddy, optional]  ──>  FastAPI (Python)  ──>  Postgres
   pages, forms, QR                auto HTTPS              API + serves the SPA     data
                                                           photos/backups on disk (/data)
```

**Ek hi container, ek hi process.** FastAPI hi API bhi deta hai aur built React files bhi serve karta hai. Lab team ke liye ye kaafi hai, aur chalana/backup karna simple rehta hai.

- **Backend: FastAPI + SQLAlchemy 2 + Alembic.** Purana app Python mein tha, to Python hi rakha. FastAPI Pydantic se har input validate karta hai, aur `/api/docs` pe API docs khud ban jaate hain. Alembic migrations app start hote hi chal jaati hain, to upgrade = naya image chalao.
- **Database: Postgres (production), SQLite (ek PC / development).** Multi-user ke liye Postgres sahi hai: row locks, concurrent writes. Code dono pe same chalta hai aur saare tests dono pe chalte hain.
- **Auth: apne users, server-side sessions.** JWT ki jagah database mein session, kyunki "logout everywhere", "is device ko sign out karo" aur user disable karna turant kaam karta hai. Cookie `httpOnly` + `SameSite=Lax`, aur har badlaav wali request pe CSRF header + Origin check.
- **Frontend: React + TypeScript + Vite + Tailwind + TanStack Query.** TypeScript galtiyan build time pe pakad leta hai. TanStack Query caching aur refresh sambhalta hai: koi entry karo to dashboard, stock, BOM sab apne aap update.
- **Layers:** `routers/` (HTTP, permissions) → `services/` (business logic, sirf `flush`) → `models.py`. Commit sirf router karta hai, isliye ek request = ek transaction. Isi se "build aadha fail" wala bug khatam hua.
- **Audit:** har badlaav usi transaction mein audit log mein likha jaata hai, to koi change chhoot nahi sakta.

### Folder structure

```
backend/
  app/
    main.py          app setup, security headers, SPA serving, auto-backup thread
    config.py        settings (env vars LABINV_*)
    models.py        database tables
    schemas.py       request validation (Pydantic)
    deps.py          login check, roles, CSRF/Origin check
    security.py      password hashing, tokens
    routers/         auth, inventory, stock (entries/BOM/build), purchasing, data
    services/        business logic: inventory, transactions, boms, purchasing,
                     reports, excel, backup, legacy (old app import), auth, audit
    migrations/      Alembic migrations
    cli.py           admin commands
  tests/             pytest (59 tests, SQLite + Postgres)
frontend/
  src/
    lib/             api client (CSRF), auth, hooks, types, formatting
    components/      UI kit, Layout (sidebar + mobile nav), ItemPicker, QR
    pages/           har screen ek file
deploy/Caddyfile     HTTPS reverse proxy
deploy/scripts/      icon generator (PWA icons)
Start_Lab_Inventory*.bat   Windows ek-click launcher
Dockerfile           2-stage build (Node se frontend, phir Python image)
docker-compose.yml   app + Postgres (+ Caddy)
```

---

## Chalao: Windows pe ek click (offline, bina Docker)

Purane app jaisa: ek PC pe, internet ke bina, data us PC ke `data` folder mein.

1. [Python 3.11+](https://www.python.org/downloads/) install karo ("Add python.exe to PATH" tick karke). Agar `frontend\dist` folder nahi hai to [Node.js LTS](https://nodejs.org/) bhi (sirf pehli baar UI build karne ke liye).
2. **`Start_Lab_Inventory.bat`** double-click karo. Pehli baar packages install hote hain (internet chahiye, ek hi baar), phir browser mein app khul jaata hai.
3. Lab ke dusre PC/phone se bhi chalana ho to **`Start_Lab_Inventory_LAN.bat`** chalao. Window mein us PC ka address dikhega (jaise `http://192.168.1.20:8000`), wahi dusre device pe kholo. Windows Firewall puche to *Private networks* pe Allow karo.

Window khuli rakho jab tak app use ho raha hai. Data: `data\lab_inventory.db` (SQLite), photos aur backups bhi `data` mein.

Poori team, alag-alag jagah se, ya hamesha-on server chahiye to neeche wala Docker + Postgres setup lo.

---

## Chalao: Docker (team / server ke liye recommended)

Server pe Docker aur Docker Compose chahiye.

```bash
git clone <your-repo-url> lab-inventory && cd lab-inventory
cp .env.example .env
# .env kholo, POSTGRES_PASSWORD ko lamba random password do:  openssl rand -hex 24
docker compose up -d --build
```

Browser mein `http://SERVER_IP:8000` kholo. Pehli baar setup screen aayegi: wahan pehla **admin** account banao. Phir **Users** page se team ke log add karo (har ek ko temporary password milta hai, pehle login pe badalna padta hai).

### HTTPS ke saath (internet pe khulna ho to zaroori)

1. Domain ka DNS A record server ke IP pe point karo.
2. `.env` mein:
   ```
   DOMAIN=inventory.mylab.org
   COOKIE_SECURE=true
   APP_BIND=127.0.0.1
   FORWARDED_ALLOW_IPS=*
   ```
3. `docker compose --profile https up -d --build`

Caddy Let's Encrypt certificate khud leta aur renew karta hai. `APP_BIND=127.0.0.1` se port 8000 bahar se band ho jaata hai, sirf Caddy ke through access.

### Admin commands

```bash
docker compose exec app python -m app.cli create-admin <username> --full-name "Name"
docker compose exec app python -m app.cli reset-password <username>
docker compose exec app python -m app.cli backup
docker compose exec app python -m app.cli import-legacy /data/lab_inventory.db   # file pehle /data mein copy karo
```

### Upgrade

```bash
git pull
docker compose up -d --build     # migrations apne aap chalti hain
```

---

## Online chalao: Supabase + Vercel (bina server ke)

Poori step-by-step guide (bilkul naye insaan ke liye, AI ko dene layak): **[DEPLOY_SUPABASE_VERCEL.md](DEPLOY_SUPABASE_VERCEL.md)**.

Short mein: Supabase mein project banao (Mumbai region), Vercel pe ye repo import karo, aur Vercel ke Environment Variables mein ye daalo:

| Variable | Kya |
|---|---|
| `LABINV_DATABASE_URL` | Supabase > Connect > **Transaction pooler** (port 6543) wali string |
| `LABINV_SUPABASE_URL` | `https://<ref>.supabase.co` |
| `LABINV_SUPABASE_SECRET_KEY` | Supabase > API Keys > secret key (`sb_secret_...`) |
| `LABINV_SETUP_CODE` | Pehla admin banate waqt ye code lagega |
| `CRON_SECRET` | Roz raat 2 baje (IST) ka auto-backup isse protected hai |

Vercel pe app serverless mode mein chalta hai: photos aur backups Supabase Storage (private bucket) mein, migrations pehli request pe, aur `/api/health` batata hai ki database/storage sahi jude hain.

## Purane app ka data laana

**Tareeka 1: app se (aasaan).** Admin login → **Import & backup** → *Bring over data from the old app*.
- Sirf data: purane app ke `data` folder se `lab_inventory.db` upload karo.
- Photos bhi: poora `data` folder zip karke upload karo.

Items, codes, categories, prefixes, entries (purane "entered by" naam ke saath), BOMs (purane `qty_nr4`/`qty_nr8` columns bhi BOM ban jaate hain), vendors, POs aur build history aa jaati hai. Purane staff naam result screen pe dikhte hain, unke liye users bana sakte ho. File sirf padhi jaati hai, kabhi run nahi hoti. Nayi install pe "replace" tick karna padta hai, aur replace se pehle safety backup apne aap banta hai.

**Tareeka 2: Excel.** Purane app ka Excel export **Import & backup → Import from Excel** mein daalo. Pehle *Check file* dikhata hai kya badlega, phir *Import*.

---

## Development (bina Docker)

```bash
# Backend (Python 3.11+)
cd backend
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements-dev.txt
uvicorn app.main:app --reload            # http://localhost:8000, SQLite in backend/data/

# Frontend (Node 20+), doosre terminal mein
cd frontend
npm ci
npm run dev                               # http://localhost:5173 (/api ko 8000 pe bhejta hai)
```

Ek PC pe bina Postgres ke chalana ho: `cd frontend && npm run build`, phir sirf `uvicorn app.main:app` chalao aur `http://localhost:8000` kholo. Data `backend/data/` mein SQLite file mein rahega.

### Tests

```bash
cd backend
pytest                                    # SQLite
TEST_DATABASE_URL=postgresql+psycopg://user:pass@localhost:5432/labinv_test pytest   # Postgres
cd ../frontend && npm run typecheck
```

Tests purane app ka behaviour bhi check karte hain: code numbering, stock maths, BOM can-make, build/undo, PO receive, purane Excel aur purane `.db` ka import.

---

## Settings (environment variables)

| Variable | Default | Matlab |
|---|---|---|
| `LABINV_DATABASE_URL` | (khaali = SQLite) | `postgresql+psycopg://user:pass@host:5432/db` |
| `LABINV_DATA_DIR` | `data` | photos, backups, SQLite file |
| `LABINV_COOKIE_SECURE` | `false` | HTTPS pe `true` karo |
| `LABINV_ALLOWED_ORIGINS` | | Dusre origin se app khulta ho to (comma separated) |
| `LABINV_SESSION_HOURS` | `12` | Itni der kuch na karo to logout |
| `LABINV_SESSION_MAX_DAYS` | `14` | Max session life |
| `LABINV_MAX_FAILED_LOGINS` / `LABINV_LOCKOUT_MINUTES` | `8` / `15` | Galat password lockout |
| `LABINV_AUTO_BACKUP_HOURS` / `LABINV_KEEP_BACKUPS` | `24` / `30` | Auto backup (0 = band) |
| `LABINV_MAX_PHOTO_MB` / `LABINV_MAX_IMPORT_MB` | `10` / `25` | Upload limits |
| `LABINV_SUPABASE_URL` / `LABINV_SUPABASE_SECRET_KEY` | | Set ho to photos/backups Supabase Storage mein (`LABINV_SUPABASE_BUCKET`, default `lab-inventory`) |
| `LABINV_SETUP_CODE` | | Set ho to pehla admin banane ke liye ye code chahiye |
| `CRON_SECRET` | | `/api/cron/backup` ke liye (Vercel cron) |

Lab name, currency, units, label footer aur "negative stock allow" app ke **Settings** page se badalte hain.

## Backups ke baare mein

App ka backup (zip) saare items, entries, BOMs, POs, vendors aur photos rakhta hai, par passwords nahi. Kabhi-kabhi ek backup download karke server se bahar rakho. Poore database ka backup chahiye (users bhi) to Postgres ka apna dump bhi lo:

```bash
docker compose exec db pg_dump -U labinv labinv > labinv-$(date +%F).sql
```
