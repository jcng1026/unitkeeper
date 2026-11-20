#!/bin/sh
# Runs once, when the database volume is first created.
# uk_owner (POSTGRES_USER) owns the schema and runs migrations; uk_app is what the API and worker log in as.
# Grants for uk_app are applied by the migrations themselves (least privilege, schema.sql "Database roles").
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v app_password="$UK_APP_PASSWORD" <<'SQL'
CREATE ROLE uk_app LOGIN PASSWORD :'app_password';
SQL
