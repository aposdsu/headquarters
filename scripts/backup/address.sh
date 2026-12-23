# Sourced before psql and pg_dump use DATABASE_URL. Neon's addresses say
# sslmode=require, which for Postgres's own tools encrypts without checking who
# answers. This asks for the server's certificate and name to be checked too,
# against the certificate authorities this computer trusts. An address with no
# sslmode, such as a database on this computer, stays as it is.
#
# Don't write the result to GITHUB_ENV or print it: GitHub hides the secret as
# it was saved, not this copy of it.
if [[ "$DATABASE_URL" =~ ^(.*[?\&]sslmode=)(prefer|require|verify-ca)(\&.*)?$ ]]; then
  DATABASE_URL="${BASH_REMATCH[1]}verify-full${BASH_REMATCH[3]}"
fi
if [[ "$DATABASE_URL" == *sslmode=verify-full* ]]; then
  export PGSSLROOTCERT=system
fi
