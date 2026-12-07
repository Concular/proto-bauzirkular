#!/bin/sh
# Starts the prototype. With LITESTREAM_S3_BUCKET set:
#   1. restore the SQLite database from S3 if the volume has none (new server, lost disk);
#   2. run the app under `litestream replicate`, which streams every change to S3 and stops
#      when the app stops.
# Without it the app runs alone and nothing is backed up (fine for a local `docker run`).
set -eu

export DATABASE_PATH="${DATABASE_PATH:-/data/app.db}"

if [ -z "${LITESTREAM_S3_BUCKET:-}" ]; then
  echo "[entrypoint] LITESTREAM_S3_BUCKET not set: running WITHOUT backup of ${DATABASE_PATH}"
  exec node server.js
fi

: "${LITESTREAM_S3_PATH:?LITESTREAM_S3_PATH must be set, e.g. my-prototype/app.db}"

echo "[entrypoint] restoring ${DATABASE_PATH} from s3://${LITESTREAM_S3_BUCKET}/${LITESTREAM_S3_PATH} if needed"
litestream restore -config /etc/litestream.yml -if-db-not-exists -if-replica-exists "${DATABASE_PATH}"

echo "[entrypoint] starting the app under Litestream"
exec litestream replicate -config /etc/litestream.yml -exec "node server.js"
