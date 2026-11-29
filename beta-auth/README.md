# Beta auth prototype — not deployed

This branch tests the server-side access boundary with synthetic data only.
It does not protect the existing public GitHub repository or Pages. Never claim
that current data is private. Do not share the current public endpoint as a
closed employee release.

Production prerequisites: owner approval; private repository/storage and no
public data.json or historical public artifacts relied on for confidentiality;
HTTPS host with reverse proxy; Telegram bot settings; employee allowlist in
server secret configuration; private synchronization delivery; real Telegram
login and unauthorized-request tests. Public historical copies may persist.
Do not place bot token or employee IDs in commits or chat. Environment variables:
TELEGRAM_BOT_TOKEN, EMPLOYEE_TELEGRAM_IDS, PRIVATE_CATALOG_FILE (absolute path
outside public assets), PORT. Bind only loopback behind HTTPS. No static data
routes. Signed initData is checked on each request; expires after one hour;
restart Mini App after expiry. This prototype does not implement rate limiting,
session management, frontend integration or deployment. Test those before release.
Telegram docs: https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
