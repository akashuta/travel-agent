# Деплой Travel Booking Agent на Northflank (отдельный проект, домен travel.tdinternal.cc)

> Пошаговый runbook. Часть шагов делает **человек** (отмечено 👤 — OAuth GitHub, секреты, DNS), часть — через **CLI** (`northflank …`).
> Образ собирается из `Dockerfile` (бэкенд **и** веб-кабинет HR), данные SQLite живут на постоянном **volume**, очереди — на **Redis**-аддоне.

## 0. Что уже готово в репозитории
- ✅ `Dockerfile` — multi-stage: ставит workspace, собирает бэкенд (`dist/`) **и веб** (`web/dist`), запускает `node dist/index.js`, порт **3000**, volume **`/data`**, `WEB_DIST_PATH=/app/web/dist`.
- ✅ `scripts/seed-transit-rules.mjs` + `scripts/transit-rules-seed.json` — засев транзитных правил.
- ✅ Визовый снапшот: `data/visa-rules-seed-2026-05-31.sqlite` (≈4365 правил) — для восстановления базы.

## 1. 👤 Предусловия (делает человек)
1. **Подключить GitHub-репозиторий к Northflank:** авторизовать GitHub-приложение Northflank для org **`node-develop`** и дать доступ к репо `node-develop/travel-agent` (Northflank → Account/Team → Integrations → GitHub). Без этого CLI не создаст сервис из репозитория.
2. **DNS для домена:** иметь доступ к управлению зоной `tdinternal.cc`, чтобы добавить CNAME на Northflank.
3. **Секреты под рукой** (значения, см. таблицу §6): Slack-токены, Duffel-ключ, Anthropic-ключ, и т.д.

## 2. Создать проект
```bash
northflank create project --name travel-agent --region europe-west   # регион выберите свой
northflank get projects        # запомните projectId (например travel-agent)
```
> Дальше во всех командах `--project travel-agent`.

## 3. Создать Redis-аддон (для BullMQ)
```bash
northflank create addon \
  --project travel-agent \
  --name redis \
  --type redis \
  --version 7 \
  --plan nf-compute-10        # минимальный план достаточно
# Получить строку подключения (внутренний URL) для REDIS_URL:
northflank get addon --project travel-agent --addon redis
```
> Из вывода возьмите внутренний `redis://…` URL → это значение `REDIS_URL`.

## 4. Создать combined-сервис из репозитория (сборка по Dockerfile)
Через CLI это удобнее всего сделать **спецификацией**. Создайте файл `nf-service.json`:
```json
{
  "name": "travel-agent",
  "billing": { "deploymentPlan": "nf-compute-20" },
  "deployment": { "instances": 1 },
  "ports": [{ "name": "http", "internalPort": 3000, "public": true, "protocol": "HTTP" }],
  "vcsData": {
    "projectUrl": "https://github.com/node-develop/travel-agent",
    "projectType": "github",
    "projectBranch": "main"
  },
  "buildSettings": { "dockerfile": { "buildEngine": "kaniko", "dockerFilePath": "/Dockerfile", "dockerWorkDir": "/" } },
  "buildConfiguration": { "pathIgnoreRules": [], "isAllowList": false },
  "runtimeEnvironment": {}
}
```
Создать сервис и привязать постоянный том на `/data`:
```bash
northflank create service combined --project travel-agent -f nf-service.json
# Постоянный том для SQLite (WAL):
northflank create volume \
  --project travel-agent --service travel-agent \
  --name data --mount /data --size 2Gi
```
> Если какой-то флаг CLI не совпадёт с вашей версией — те же шаги (репозиторий, Dockerfile, порт 3000, том `/data`) делаются в веб-консоли Northflank: **Create Service → Combined → from Git → Dockerfile**.

## 5. Включить автодеплой на push в main
В настройках сервиса включите **CI/CD: build & deploy on push** для ветки `main` (CLI: `northflank update service` или в UI вкладка CI/CD). Тогда каждый merge в `main` пересобирает и деплоит.

## 6. Переменные окружения
**Несекретные** (можно задать сразу):
```bash
northflank update service env --project travel-agent --service travel-agent \
  --add NODE_ENV=production \
  --add PORT=3000 \
  --add DB_PATH=/data/travel.sqlite \
  --add WEB_DIST_PATH=/app/web/dist \
  --add WEB_ORIGIN=https://travel.tdinternal.cc \
  --add SKIP_SLACK=false \
  --add WORKERS_ENABLED=true \
  --add "VISA_REFRESH_CRON=0 4 * * *" \
  --add REDIS_URL=<внутренний redis URL из §3>
```
**👤 Секретные** — задаёт человек (через UI «Secret» или `northflank` с осторожностью; в логи не попадают). Ключи:

| Переменная | Что это | Обяз. |
|---|---|---|
| `SLACK_BOT_TOKEN` | Slack bot token (`xoxb-…`) | да |
| `SLACK_APP_TOKEN` | Slack app token (`xapp-…`, socket mode) | да |
| `SLACK_SIGNING_SECRET` | Slack signing secret | да |
| `SLACK_COORDINATOR_CHANNEL_ID` | ID координаторского канала (`C…`) | да |
| `DUFFEL_API_KEY` | Duffel ключ (`duffel_test_…` или `duffel_live_…`) | да |
| `ANTHROPIC_API_KEY` | ключ Anthropic | да |
| `LANGSMITH_API_KEY`, `LANGSMITH_PROJECT` | трейсинг | да |
| `BETTER_AUTH_SECRET` | случайная строка (`openssl rand -hex 32`) для веб-логина | да |
| `GOOGLE_*`/`GMAIL_*` (base64 JSON), `GOOGLE_SHEET_ID`, `GMAIL_SENDER` | Sheets/письма | опц. |
| `VISA_REFRESH_NOTIFY_CHANNEL`, `VISA_VERIFY_NOTIFY_CHANNEL` | каналы уведомлений visa-ingest | опц. |

> Полный список и значения по умолчанию — в `src/config/env.ts` и `.env.example`.
> ⚠️ Для боевых покупок/реалистичных пересадок (мульти-степ виза) используйте **боевой** `DUFFEL_API_KEY` (`duffel_live_…`). На `duffel_test_` рейсы дешёвые и стыковки на фиксированных маршрутах (см. `TESTING_GUIDE_RU.md` §6).

## 7. Кастомный домен travel.tdinternal.cc
```bash
northflank create domain --name travel.tdinternal.cc
northflank verify domain --domain travel.tdinternal.cc        # покажет TXT/способ верификации
```
👤 **DNS:** добавьте в зоне `tdinternal.cc` запись по инструкции Northflank (обычно **CNAME** `travel` → выданный Northflank хост, или их verification TXT). После верификации привяжите домен к порту `http` сервиса (UI: Service → Networking → Domains → Add, или `northflank add domain-to-port`). TLS Northflank выпустит автоматически. Убедитесь, что `WEB_ORIGIN=https://travel.tdinternal.cc` (для Better Auth).

## 8. Первый деплой
- Если включён автодеплой (§5) — он стартует сам после привязки репо/при первом сохранении.
- Иначе вручную: `northflank restart service --project travel-agent --service travel-agent` (или «Build & Deploy» в UI).
- Следить за сборкой: `northflank get builds --project travel-agent --service travel-agent` / логи в UI.

## 9. 👤 Пост-деплой: загрузить данные в БД (на volume)
Контейнер стартует с **пустой** SQLite на `/data` — нужно один раз залить визовые/транзитные правила и создать HR-логин.

**Рекомендуемый (самый простой) путь — залить уже готовую локальную базу.**
В локальной `data/travel.sqlite` уже есть **4675 визовых + 1683 транзитных правила** (мы их засеяли). Достаточно загрузить этот файл на volume:
```bash
# Сначала остановить локальный бэкенд (или сделать WAL-checkpoint), чтобы файл был консистентен:
lsof -ti tcp:3000 | xargs kill 2>/dev/null
# Залить готовую базу на volume контейнера:
northflank upload --project travel-agent --service travel-agent \
  ./data/travel.sqlite /data/travel.sqlite
# Перезапустить сервис, чтобы он подхватил базу:
northflank restart service --project travel-agent --service travel-agent
```
Затем создать **логин HR** для веб-кабинета:
```bash
northflank exec --project travel-agent --service travel-agent -- \
  node dist/cli/seed-hr-user.js hr@tdinternal.cc '<пароль>' 'HR'
```

**Альтернатива (с нуля на стенде):** залить визовый снапшот, затем добавить транзитные правила:
```bash
northflank upload --project travel-agent --service travel-agent \
  ./data/visa-rules-seed-2026-05-31.sqlite /data/travel.sqlite      # визы (≈4365)
northflank upload --project travel-agent --service travel-agent \
  ./scripts/transit-rules-seed.json /data/transit-rules-seed.json
# затем выполнить сид транзита внутри контейнера (см. §11 — нужен seed-скрипт в образе),
# либо проще — использовать рекомендуемый путь выше (готовая локальная база).
```

## 10. Проверка
1. Открыть **https://travel.tdinternal.cc** — должен открыться веб-кабинет HR (логин из §9.3).
2. Проверить визы: бронь RU → Berlin должна уйти в визовую эскалацию (если каждая бронь «could not be verified» — данные не залиты, см. §9).
3. Дальше — по `TESTING_GUIDE_RU.md`.

## 11. Что ещё стоит доделать (для удобного деплоя)
- В runtime-образ можно добавить копирование `scripts/` (+ `scripts/transit-rules-seed.json`) и снапшота, чтобы засев данных делался прямо `northflank exec` без `upload`. Сейчас рекомендуем **готовить `travel.sqlite` локально** (визы+транзит уже залиты в `data/travel.sqlite`) и загружать его на volume через `northflank upload`.
- Опционально: отдельный Northflank **Job** для `visa:refresh`/seed вместо ручного `exec`.

---
> Точные флаги CLI зависят от версии `northflank` (у нас 0.11.7). Если флаг не совпал — те же действия доступны в веб-консоли Northflank; OAuth GitHub и верификация домена в любом случае делаются в UI.
