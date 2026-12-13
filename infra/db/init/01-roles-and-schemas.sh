#!/bin/sh
# Runs once, when the database volume is created for the first time.
# One login role per service, each owning only its own schema.
set -eu

: "${AUTH_DB_PASSWORD:?AUTH_DB_PASSWORD is not set}"
: "${RESULTS_DB_PASSWORD:?RESULTS_DB_PASSWORD is not set}"

psql -v ON_ERROR_STOP=1 \
  --username "$POSTGRES_USER" \
  --dbname "$POSTGRES_DB" \
  -v auth_pw="$AUTH_DB_PASSWORD" \
  -v results_pw="$RESULTS_DB_PASSWORD" \
  -v db="$POSTGRES_DB" <<'SQL'
-- pgvector lives in public; results-service uses its type for test-name embeddings.
CREATE EXTENSION IF NOT EXISTS vector;

-- Nobody but the owner may create objects in public.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

CREATE ROLE auth_svc LOGIN PASSWORD :'auth_pw';
CREATE ROLE results_svc LOGIN PASSWORD :'results_pw';

CREATE SCHEMA auth AUTHORIZATION auth_svc;
CREATE SCHEMA results AUTHORIZATION results_svc;

ALTER ROLE auth_svc SET search_path = auth;
ALTER ROLE results_svc SET search_path = results, public;

REVOKE ALL ON DATABASE :"db" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"db" TO auth_svc, results_svc;
SQL
