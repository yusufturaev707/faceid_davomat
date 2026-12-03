# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

FaceID / davomat (attendance) platform for national exam sessions: FastAPI + InsightFace backend,
React/TS admin panel, a Telegram Mini App for exam-center staff (davomat), two aiogram Telegram bots,
and PyQt6 desktop clients (separate repo) at the exam centers. All UI text, comments and error messages are in **Uzbek** — match that when editing.

Repo layout: `backend/` (API + Celery), `frontend/` (Vite/React admin + the davomat Mini App as a second
Vite entry), `davomat_bot/` (launcher for the attendance Mini App), `statistic_bot/` (admissions-stats bot), `deploy/` (systemd units + frontend deploy script),
`API_DOCS.md` (external `X-API-Key` contract for third-party systems — the root `README.md` is only
a two-endpoint excerpt of it).

## Commands

**Backend** (`cd backend`, venv in `backend/venv`):
- Dev server: `uvicorn app.main:app --reload --host 0.0.0.0 --port 8000`
- Celery (two queues, run both — also listed in `celery_commands.py`):
  `celery -A app.celery_app worker -Q verify --pool=threads --concurrency=4 --loglevel=info`
  and `celery -A app.celery_app worker -Q storage --pool=threads --concurrency=8 --loglevel=info`
- Celery beat (token/login cleanup): `celery -A app.celery_app beat --loglevel=info`
- Migrations: `alembic upgrade head` · new: `alembic revision --autogenerate -m "..."`
- Single-head check (run before committing a migration): `python scripts/check_alembic_single_head.py`
- Seed roles + admin: `python -m app.db.seed` (password from `ADMIN_INITIAL_PASSWORD`, else random to stdout)
- Seed statistic-bot users: `python -m app.db.seed_statistic_bot` (reads `ADMIN_IDS` / `STAFF_IDS` out of
  `statistic_bot/.env`; idempotent one-shot — afterwards users are managed in the admin panel)
- Tests: `pytest` · single file `pytest tests/unit/test_permissions_catalog.py` · single test `pytest tests/unit/test_api_key_hashing.py::test_name -x`
- Local stack: `docker compose up -d` (from `backend/` — postgres 16, redis 7, api, two celery workers)

**Frontend** (`cd frontend`): `npm run dev` (5173, proxies `/api/v1` → `127.0.0.1:8000`; Mini App at
`/miniapp/` — open it outside Telegram via the URL from `backend/scripts/miniapp_dev_url.py <telegram_id>`), `npm run build`
(`tsc -b && vite build`), `npm run test` (vitest), `npm run test:watch`. `npm run lint` is declared but
**eslint is not in devDependencies** — it fails until installed.

**Bots** — each has its own `.venv` and `requirements.txt`, and must be run from its own directory:
`cd davomat_bot && python main.py` · `cd statistic_bot && python bot.py`.

**Prod**: gunicorn + uvicorn workers over a unix socket (`backend/gunicorn_config.py`), systemd units in
`deploy/systemd/` (`sudo deploy/systemd/install.sh` installs them; paths are hardcoded to
`/var/www/faceid_davomat`). Frontend: `sudo bash deploy/frontend-deploy.sh` — nginx serves `frontend/dist` directly, so the script
builds into `dist.new` (`npm run build -- --outDir …`), checks that both `index.html` and
`miniapp/index.html` came out, then swaps it in atomically and keeps the previous build as `dist.old`.

## Configuration

`backend/.env` (see `.env.example`). `app/config.py` is the single Settings source — `app/core/config.py`
is a deprecated re-export. Many fields have **no default and are required**, and a validator rejects
`SECRET_KEY`/`API_KEY_PEPPER` shorter than 32 chars or matching known placeholders: with a bad `.env`
the app refuses to start rather than running insecurely. DB defaults to
`postgresql://postgres:4144@localhost:5432/faceid_db`.

Each bot has its own `.env` next to its `config.py` (`BOT_TOKEN`, `API_BASE_URL`, `API_KEY`; davomat bot also
`WEBAPP_URL`, must be https). The Mini App needs `DAVOMAT_BOT_TOKEN` (same token as the davomat bot) and
`DAVOMAT_MINIAPP_USER_ID` in `backend/.env`, else its endpoints return 503. Deploy: `deploy/DAVOMAT_MINIAPP.md`.

## Architecture

**Request pipeline** (`app/main.py`): SecurityHeaders → RequestId/access-log/metrics → slowapi rate
limiter → CORS → `api_router` under `/api/v1`. Lifespan does a DB ping, `sync_permission_catalog()`, then
starts InsightFace loading in a background thread. `/metrics` (Prometheus text) is 404 unless
`METRICS_AUTH_TOKEN` is set, then requires a bearer token.

**Auth** (`app/dependencies.py`): `X-API-Key` **or** `Authorization: Bearer` — sending both is a 400
(header-injection guard). JWT `jti` is checked against a Redis blacklist so logout takes effect
immediately. Refresh tokens are hashed (SHA-256) with a `family_id`; rotation keeps the family and
revokes the old token — reuse detection lives there, and `online_users.py` derives "who is online"
from those families. Frontend keeps the access token in `sessionStorage` (`src/tokenStore.ts`), the
refresh token in an HttpOnly cookie, sends `X-CSRF-Token` from a readable cookie on mutating requests,
and de-dupes concurrent refreshes into one promise (`refreshTokensOnce` in `src/api.ts`).

**Permissions** — the core cross-cutting concern:
- `app/core/permissions.py` (`class P`) is the single source of truth. Endpoints use
  `Depends(PermissionChecker(P.X.code))`; `role_key == 1` (admin) bypasses every check.
- `app/core/permission_sync.py` runs on every startup: adds new codenames, updates existing names,
  grants all of them to the admin role, backfills split-off permissions from their source permission,
  and deletes codenames listed in `_REMOVED_PERMISSIONS`. Adding a permission = add to `P` + restart;
  no seed re-run needed.
- `frontend/src/permissions.ts` mirrors the same codename strings by hand — **change both together**;
  `frontend/src/permissions.test.ts` guards the frontend side.
- Access is separate from *scope*: `app/core/region_scope.py` decides which region's rows a user may
  see (`student:all_regions` permission, else the user's own `region_id`). Endpoints call both.

**Exam-session state machine** (`app/crud/test_session.py`, keys 1–5: created → loading → embedding →
active → finished). `PATCH /test-sessions/{id}/state` is the orchestration point: key=2 dispatches the
student-loader Celery task, key=3 dispatches embedding extraction, key=4 refuses to activate unless
every student is `is_ready` and rolls the state back otherwise. Transitions that start heavy jobs
require extra permissions beyond `test_session:update`. Progress for both long jobs is written to
Redis and polled by the frontend (`/student-load-progress`, `/embedding-progress`).

**Face pipeline** (`app/services/face_service.py`): `FaceAnalysis("buffalo_l")` on ONNX Runtime CPU,
loaded once per *process* as a module singleton guarded by a `threading.Event` — never touch the model
before the event is set. Celery loads its own copy per worker/child (`worker_process_init`), so the
FastAPI singleton is not shared. `FACE_ONNX_INTRA_THREADS=1` is deliberate: one core per inference so
`EMBEDDING_WORKERS` threads can run inferences in parallel (`services/embedding_extractor.py`, which
streams students in chunks of 500 to bound memory).

**Celery** (`app/celery_app.py`): `verify` queue = CPU-bound face work, `storage` queue = fire-and-forget
image writes. `visibility_timeout` is raised to 9h because the 700k-student loader runs for hours and
Redis would otherwise redeliver it to a second worker. `POST /photo/verify-photo` checks Redis queue
length first and returns 429 + `Retry-After` under backpressure, then returns a `task_id` the client
polls. Embedding extraction (`/embedding/extract`) is the exception — synchronous, off-thread, no Celery.

**Layering**: `api/v1/endpoints/*` (HTTP + permissions) → `crud/*` (SQLAlchemy queries, `CRUDBase`
generic) and `services/*` (business logic, Excel/PDF export, external HTTP) → `models/*` (SQLAlchemy 2.0
`Mapped[]` declarative). Reference tables (regions, zones, tests, smenas, states, reasons, genders,
blacklist) are all served by `endpoints/lookup.py` with per-table permissions.

**Davomat Mini App** — the staff UI for attendance. The davomat bot only checks access on `/start` and hands
out a `web_app` button (plus a global chat menu button); all flows run in `frontend/src/miniapp`
(stack navigation bound to Telegram BackButton, native MainButton / QR scanner with in-page fallbacks when
there is no Telegram host) against `endpoints/davomat_miniapp.py` under `/davomat-miniapp`. Auth is
`Authorization: tma <initData>` — the HMAC is re-validated with the bot token on every request
(`core/telegram_webapp.py`), then the active `DavomatBot` is loaded; no API key/JWT/CSRF. Because the client is
untrusted, `face-verify` returns a signed `verify_ticket` (operator, student, smena, region, score, selfie
SHA-256; `services/davomat_miniapp.py`) and `mark-attendance` accepts only that ticket plus the same selfie.
Three Face ID checks, named the same in the Mini App and the desktop 1x1 modal: «GTSP + test» (`face-verify`;
desktop `/students/check-faceid-gtsp`), «Baza + test» (`face-verify-db`; desktop `/students/check-faceid-db`) —
JShShIR only, selfie ↔ the session's own `student_ps_data` (stored embedding first, else `ps_img`; scored by
`face_service.match_score`, the same γ=0.5 scale as GTSP), same smena/region/ariza rules and the same ticket, extra
status `no_photo` — and «Faqat GTSP».
`face-check` is the test-less variant (Home → «Faqat GTSP»): GTSP photo ↔ selfie only, no student lookup,
no ticket, nothing written — but it is a GTSP lookup for *any* passport, so it is rate-limited and audit-logged.
"100% kelgan guruhlar" (every student of a smena+zone+`gr_n` attended, cheating counts as attended, `gr_n<=0`
ignored) is computed once in `session_dashboard_stats.collect_full_groups` and used by both the admin
`/dashboard-stats/regions/{id}/full-groups` (lazy, per region modal) and the bot/Mini App `BotZoneStat.full_groups`.
Absentee Excel files are pushed into the user's chat via Bot API `sendDocument`, and «Davomatni guruhga yuborish»
(`/sessions/{id}/stats/send`) sends the same stats as a forward-ready HTML message via `sendMessage`
(`services/davomat_stats_message.py`; split at ~3800 chars into numbered parts, no inline buttons — they would
be meaningless once forwarded); `CheatingLog.user_id` is
`DAVOMAT_MINIAPP_USER_ID`. The ID-card QR has three readers, no npm dependency added: the in-app live camera
(`components/QrCamera.tsx` — `getUserMedia` + `BarcodeDetector` when present, else a shutter that posts the
frame to `passport-qr` for zxing-cpp), Telegram's native scanner (mobile only) and a plain image upload;
the camera falls back to a `capture="environment"` file input whenever `getUserMedia` is blocked (http,
denied permission, camera busy). Rotation and perspective skew are zxing's own job; the measured failure
causes are soft focus and a QR too small in frame, so `_QR_ATTEMPTS` re-reads a failed frame sharpened
(unsharp mask) and 2× upscaled before giving up — only on failure, ~65 ms worst case. Business rules are shared with the X-API-Key bot endpoints through
`services/davomat_bot_service.py` — change them there, not in either router. Endpoints decorated with
`@limiter.limit` must not use `from __future__ import annotations` (FastAPI then can't resolve the body model
through the slowapi wrapper and treats it as a query param).

**«Hududni o'zgartirish»** (desktop 1x1 modal → `POST /students/change-zone`, `services/student_zone_change.py`,
permission `student:change_zone`, backfilled from `student_log:create`): a candidate who turned up at another
building is moved — all rows of one (smena, zone) slot of that JShShIR in the session — to the operator's
`session_smena_id` + `zone_id`, `gr_n=999`, `sp_n=0`, `proctoring_schedule_id=NULL` (the old PC number belongs to
the other building). Slot choice: same smena → same day → any; two slots on one level, or an applied/cheating/
already-entered row → 409. Target zone must be in the user's region; the source may be any region (that is the
point). Server-only audit columns `students.is_changed_zone` / `last_zone` (the *original* zone, kept on repeat
moves) / `changed_zone` never reach the desktop DB. Already in the target slot → `already_here` with the same
payload, so a retry after a lost response still syncs. The response carries the rows in `/test-sessions/{id}/students`
shape; the desktop upserts them and reloads the smena gallery from its local DB. Admin export: «Hududi o'zgarganlar»
next to «Kelmaganlar» (`/dashboard-stats/changed-zone-export`, `statistics:changed_zone`, `services/changed_zone_excel.py`).
Admin StudentsPage: `is_changed_zone` filter, table dot, detail box and an edit section (`last_zone`/`changed_zone` pick
from ALL zones — the original one is usually another region, so only existence is checked, not scope). `update_student`
clears both zones whenever the flag ends up False. The filter must stay in every consumer of `buildFilterParams`
(list, export, GTSP bulk, reassign bulk, gender report) — FastAPI drops unknown query params silently, so a bulk action
would otherwise hit rows the table did not show (`tests/integration/test_student_changed_zone_admin_api.py`).

**`students.is_cert`** («JShShIR bilan kirgan»): attendance added *without* a face check because the session's stored
photo is not the candidate's (a parent's or someone else's). Two writers: the desktop «JShShIR» modal
(`StudentLogBulkItem.is_cert` → `bulk_create_student_logs` only ever *raises* it, so ordinary re-sends never clear it)
and Mini App «JShShIR + rasm» (`/cert-lookup` → `/cert-attendance`, `services/davomat_bot_service.cert_*`): same
smena/region/ariza rules as `face-verify`, no ticket (nothing server-verified to sign), the selfie must contain a face
(`detect_faces`, run after the cheap checks, outside the DB transaction), it is stored in `StudentLog`, then
`mark_attendance(is_cert=True)`. The flag describes the *current* attendance: every removal path (desktop
`/students/{id}/remove-attendance`, bot/Mini App `remove-attendance`, admin edit leaving `is_entered=False`) clears it.
Admin StudentsPage: «JShShIR bilan kirgan» filter, table dot and detail badge — the filter is in every
`buildFilterParams` consumer like `is_changed_zone`. Partial index `ix_students_cert`.

**«Arizalar» — to'lovni qaytarish arizalari** (`services/applications_sync.py`, task `tasks.sync_applications` on
`storage`, permission `test_session:sync_applications` backfilled from `test_session:update`; test-session page →
`components/ApplicationsSyncModal.tsx`, button «Arizalarni biriktirish»): for CEFR/MS/MS-PEDU sessions only, the source URL is the loader's own
`API_*` URL with the `/index` path segment swapped for `/cancel-task-items` (same envelope + paging as MS;
`{"status":0,"message":"Ma'lumot topilmadi"}` = no applications that day, not an error). Per exam day of the session,
`task_id` = `Student.s_code` *within that session+day* → `is_applied=True` and `desc_apply` = `Ariza turi: <applicant_type>
· Holati: <status>` (≤255, `format_apply_desc`). That string is the contract: desktop shows it raw, the admin
(`components/ApplyDescView.tsx`) and Mini App (`miniapp/components/ApplicationNotice.tsx`) split it with
`src/utils/applyDesc.ts` — change both sides together. Rules: already-entered rows are never flagged (the desktop download
skips applied rows, so an attended candidate would vanish from the client) and are listed in the report; flags are only raised, never cleared; a day is written only after
all its pages were read (a failed day is untouched, the others still commit). **Deliberately decoupled from student
loading**: the loaders never call it (guarded by `test_student_loading_does_not_touch_applications`); it runs only from
the button, which is enabled once the session has students and no load is running (`blocked_reason`, also the POST 409).
A reload rewrites the rows, so applications must be attached again. Progress + last result live in Redis 7 days
(`applications_sync:{id}`), one run per session (`applications_sync_lock:{id}`).
Applied rows are blocked from attendance but **counted as «Kelmadi» in every stat** — `/statistics`, its Excel,
full groups, `/test-dashboard`, both absentee Excels and the Mini App stats; none of them filters `is_applied`
(guarded by `tests/unit/test_applied_counted_as_absent.py`).

**Server monitoring** (`endpoints/server_monitor.py` + `services/server_monitor.py`, frontend
`/server-monitor`): CPU/RAM/disk/network via `psutil`, `systemctl show` for `MONITOR_SYSTEMD_UNITS`,
`pg_stat_*`, Redis `INFO` + Celery queue lengths, Celery `inspect`, log tails from `MONITOR_LOG_DIRS`
(read from the end, secrets redacted, only enumerated files — no paths from the client) and `journalctl`.
Gated by `require_super_admin` (`User.is_super_admin` = id 1 *and* admin role; API keys rejected), **not** by
a permission codename — so it never appears in `class P` / `permissions.ts`, and the admin role does not get it.
Read-only by design (no restart buttons). Load history comes from the beat task `tasks.monitor_sample`
(every 60 s, `storage` queue) into a capped Redis list (24 h); no beat → empty charts and an info alert.

**Telegram bots** — both are aiogram 3, long polling, and hold **no DB connection**:
everything goes through the backend over HTTP with one shared `X-API-Key` and a single reused
`aiohttp.ClientSession` (`davomat_bot/services/api_client.py`, `statistic_bot/services/backend_client.py`).
That key authenticates the *bot*, not the person — per-request authorization is by `telegram_id` against
`/davomat-bot/check/{id}` and `/statistic-bot/check/{id}`. Bot users are **not** `users` rows and have no
permission codenames; the two tables use deliberately different role models:
- `DavomatBot.role_id` → FK to `roles`, plus a `davomat_bot_regions` M2M. CRUD enforces that
  `role_key == 4` gets exactly one region, other roles one or more.
- `StatisticBot.role` is a bare int (1 Admin / 2 Rahbar / 3 Xodim), no FK — roles 2 and 3 hide payment
  status and 2025 data, enforced bot-side.

Admin CRUD for both lives under `/admin/davomat-bots` and `/admin/statistic-bots`
(`DavomatBotsPage` / `StatisticBotsPage` in the frontend). The davomat flow (same in both routers) is
sessions → pick day+smena → `face-verify` (ID-card QR = MRZ line, `ps_ser`/`ps_num` at `[5:14]`, JShShIR at
`[15:29]`, decoded server-side with `zxing-cpp`; selfie compared against the GTSP photo, plus a DB check that the
student really belongs to *that* smena) → `mark-attendance` (`Student.is_entered=True` + `StudentLog` UPSERT,
keeping the `bulk_create_student_logs` invariants). `find-by-jshshir` + `remove-attendance` undo attendance
without touching `StudentLog` history; `cheating` writes `CheatingLog` + `StudentBlacklist` rows.

**Frontend** (React 18 + TS + Tailwind, react-router v6): routes nest `ProtectedRoute` → `Layout` →
`PermissionRoute`, which takes `permission` / `anyOf` / `allOf` plus a `redirectTo`. `HomeRedirect` in
`App.tsx` picks the landing page from the user's permissions — its condition must stay identical to the
`/test-dashboard` route guard or `/` becomes a redirect loop. In-page elements use `PermissionGate` and
the `usePermission()` hook; `AuthContext` holds the user and their permission list. **The frontend has no
admin bypass** — it relies on permission sync having granted admin everything, while the backend
`PermissionChecker` short-circuits on `role_key == 1`. Revoke a permission from the admin role by hand
and the UI hides the feature while the API still allows it (`isAdmin` is for UI banners only).
`LookupCrudPage` is the generic table/form behind every reference-table page.

**Admin design system (MD3, fluid)** — `src/index.css` + `tailwind.config.js`:
- `html` font-size is fluid at ≥1024px (`10px + min(0.3125vw, 0.63vh)`, clamped 15–40px; ≈16px on Full HD,
  18px on 2K, 22px on 4K) times `--ui-scale` (`data-ui-scale`, Settings → «Interfeys o'lchami»). Everything in
  rem scales with it, so write arbitrary sizes as rem (`text-[0.8125rem]`, not `text-[13px]`); only hairlines
  (borders, blur, ≤2px) stay px. Tailwind `screens` stay px and gain `3xl` 1920 / `4xl` 2560 / `5xl` 3840.
- `Layout` has **no max-width** on the content area — lists and tables span the whole screen; narrow pages
  (forms, details) set their own `max-w-*`. `main` is `overflow-x-clip`, not `hidden` (hidden breaks `sticky`).
- `gray-*` / `slate-*` are **not** Tailwind's palettes: they map to `--gray-*` / `--slate-*`, MD3 "tinted
  neutrals" recomputed per theme colour (same lightness, theme hue). MD3 roles: `bg-surface-bg`,
  `bg-surface-container{-lowest,-low,,-high,-highest}`, `text-on-surface[-variant]`, `border-outline[-variant]`,
  `bg-primary-container`/`text-primary-on-container`. Theme colour, mode (`light`/`dark`/`system`), scale and the
  sidebar rail state live in localStorage; `index.html` applies them before React mounts (no dark-mode flash) —
  keep its keys in sync with `ThemeContext.tsx`.
- Sidebar is data-driven (`sections` in `Sidebar.tsx`, each item's permission check in `show`); on lg+ it
  collapses to an icon rail with portal tooltips. Font: self-hosted `@fontsource-variable/inter` (no CDN).

**External systems**: student rosters stream in from CEFR/MS/MS-PEDU/IIV/OTM-DTM APIs (`services/student_loader.py`,
`Test.key` → Settings field in `_API_SETTINGS`; MS-PEDU = `Test.key='ms-peducation'`, `API_MS_PEDU` — the MS API on a
`peducation-face` URL, so it reuses `_parse_ms` and the MS paging; paginated, `bulk_insert_mappings`; the source's own id — CEFR/MS `task_id`, IIV `request_id`, OTM `id` — goes to
`students.s_code`; a row is a duplicate only if the (`s_code`, `imei`) pair repeats on the *same exam day* of the
session — the same pair on another day is written again, and rows with `s_code == 0` or no `imei` are not checked), zones sync from the OTM buildings API (`services/zone_sync.py` —
`Zone.building_id` is the *external* building id, not `Zone.id`), passport photos come from GTSP
(`services/gtsp_client.py`). All are driven by `API_*` settings and return 503 when unset.

**Proctoring: kompyuter biriktirish va bron** — test sessiyasi sahifasida «Kompyuterlarni
biriktirish» (`components/SeatAssignmentModal.tsx`, ruxsat `test_session:assign_seats`): kun+smena va
Proctoring'dagi ochiq sessiya tanlanadi → «Tekshirish» (`dry_run`) → «Biriktirish»
(`services/seat_assignment.py`). Proctoring'ning ishchi kompyuterlari har bino ichida guruh+familiya
tartibida `students.sp_n` ga yoziladi — desktop client uni o'zgarishsiz "JOY" sifatida ko'rsatadi, shuning
uchun client ma'lumotni biriktirishdan KEYIN yuklab oladi. Yangi jadval yo'q:
- `students.proctoring_schedule_id` — "`sp_n` endi KOMPYUTER RAQAMI" belgisi va bron qaysi Proctoring
  sessiyasiga ketishi (sessiya bitta binoga ham tegishli bo'lishi mumkin, shuning uchun smenada emas, qatorda).
  NULL — `sp_n` loader qiymati. **Loaderlarga tegilmagan**: ular `sp_n` ga manba o'rnini yozaveradi
  (OTM'da hammasi `1`).
- Qisman unikal indeks `uq_students_smena_zone_pc` (`WHERE proctoring_schedule_id IS NOT NULL`) — bitta
  smena+binoda kompyuter bir marta. Oddiy `WHERE sp_n > 0` loaderlarni yiqitardi. Yozish IKKI BOSQICHDA
  (avval egasiz, keyin yakuniy) — joy almashganda indeks o'rtada urilmasligi uchun.
- Bir JShShIR smenada bir necha qatorda (turli fan) — kompyuter bitta, raqam hammasida, egalik faqat
  birinchisida; bron task'i egani JShShIR bo'yicha topadi.
- Qayta ishga tushirish barqaror: Proctoring'dagi mavjud bron → oldingi to'g'ri biriktiruv → bo'sh joylar.
  Joysiz nomzodda `sp_n=0` (loader qiymati qolsa kompyuter raqami bo'lib o'qilardi). Proctoring'da yo'q
  bino tegilmaydi.
- Bino ikki tizimda `regions.number` + `zone.number` = Proctoring `dtm_id` + `number` bilan bog'lanadi.

Bron: `is_entered` yozadigan ikki yo'l — `POST /students/logs/bulk` (desktop, har nomzoddan keyin darhol
yuboradi) va `mark_attendance` (Mini App/bot) — commit'dan keyin `services/proctoring_booking.py` ni
chaqiradi → `tasks.proctoring_book_seat` (`storage` navbati, 8 qayta urinish, 10→300 s). Davomat yo'lida
HTTP yo'q; chetlatilganga bron yuborilmaydi; 4xx (`seat_unavailable`, `seat_in_use`) — qaror, qayta
urilmaydi. `services/proctoring_client.py` (`httpx`, `X-API-Key`, `PROCTORING_API_URL/KEY/TIMEOUT`,
bo'sh bo'lsa endpointlar 503, bron jimgina o'chiq).

## Gotchas

- Two alembic directories exist. `alembic.ini` points at **`app/db/migrations`** — that is the live one.
  `backend/alembic/` is a stale leftover; don't add revisions there.
- `tests/conftest.py` sets required env vars before importing settings and swaps the DB for SQLite
  (`StaticPool`); tests never touch postgres. `Base.metadata.create_all` fails on SQLite (`student_logs.ip_address`
  is `INET`), so any test using the `tables`/`client` fixtures errors — test endpoints with `TestClient(app)`
  (no lifespan) plus dependency overrides/monkeypatching, as `tests/integration/test_davomat_miniapp_api.py`
  does. Stray empty `tests/unit.py` / `tests/integration.py` files sit next to the real package dirs — the
  packages are what pytest collects. Coverage is thin, so most changes are verified by running the stack.
- `davomat_bot/config.py` accepts a tuple of env files and falls back to `.env.example` when `.env` is
  missing — a bot with no `.env` starts anyway on the committed example credentials instead of failing
  loudly. `statistic_bot/.env` is committed and is what `seed_statistic_bot` reads. The davomat bot token is
  also the Mini App's auth secret (whoever has it can forge `initData` for any user) — never commit or log it;
  `core/logging.py` redacts `/bot<token>/` from `httpx` request logs.
- Datetimes are timezone-aware (`TIMESTAMP(timezone=True)`); several migrations exist purely to convert
  naive columns. Keep new datetime columns tz-aware.
- `StudentLog.first_captured` / `last_captured` are raw BYTEA selfies — `SELECT *` on that table is expensive.
- `/api/v1/health`, `/api/v1/healthcheck` and the root `/health` are unauthenticated and hit by desktop
  clients every few seconds; gunicorn filters all three out of the access log. Keep them I/O-free.
- Root `Dockerfile` and root `docker-compose.yml` are empty — the real ones live in `backend/`.
- Upload hardening: `app/__init__.py` sets `OPENCV_IO_MAX_IMAGE_PIXELS` (decompression-bomb guard) and OpenCV
  reads it only at `import cv2` — nothing may import cv2 before the `app` package. Base64 images stored raw in
  BYTEA go through `image_decoder.decode_image_b64_raw`; uploaded `.xlsx` through `services/xlsx_safety.open_xlsx`
  (zip-bomb + row caps; refuses to parse without `defusedxml`); exporter data cells through `xlsx_safety.text_cell`
  (openpyxl turns any string starting with `=` into a formula).
- Request bodies are capped by `core/body_limit.py` (pure ASGI, added *first* so the early 413 still gets CORS/security
  headers): `MAX_REQUEST_BODY_BYTES` (32 MB) everywhere, `MAX_REQUEST_BODY_BYTES_LARGE` for `/result-analysis/` and
  `/students/logs/bulk`. `starlette` is pinned explicitly in `requirements.txt` — fastapi itself only says `>=0.46`.
