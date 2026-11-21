#!/bin/sh
# Runs once, when the database volume is first created: a separate database for automated tests, so test
# rows never land in the development data (and the audit log there, which can't be cleaned, stays clean).
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
CREATE DATABASE unitkeeper_test OWNER uk_owner;
SQL
