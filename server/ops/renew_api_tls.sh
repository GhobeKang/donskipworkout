#!/bin/sh
set -eu

certificate_host=kuuki-jp.com
expected_lineage=/etc/letsencrypt/live/kuuki-jp.com
certificate_directory=/opt/donskipworkout/certs
api_container=dontskip_attendance_api_1

# Certbot runs deploy hooks for every renewed certificate on this host.
if [ "${RENEWED_LINEAGE:-}" != "$expected_lineage" ]; then
    exit 0
fi

umask 077
exec 9>/run/lock/donskipworkout_tls.lock
flock -w 5 9

openssl x509 -in "$RENEWED_LINEAGE/fullchain.pem" -noout -checkend 86400
openssl verify -purpose sslserver -verify_hostname "$certificate_host" \
    -CApath /etc/ssl/certs -untrusted "$RENEWED_LINEAGE/chain.pem" \
    "$RENEWED_LINEAGE/cert.pem"
certificate_public_key=$(openssl x509 -in "$RENEWED_LINEAGE/fullchain.pem" -noout -pubkey)
private_public_key=$(openssl pkey -in "$RENEWED_LINEAGE/privkey.pem" -pubout)
if [ "$certificate_public_key" != "$private_public_key" ]; then
    printf '%s\n' 'API TLS certificate and private key do not match.' >&2
    exit 1
fi

if [ -L "$certificate_directory" ] || [ -L "$certificate_directory/fullchain.pem" ] || [ -L "$certificate_directory/privkey.pem" ]; then
    printf '%s\n' 'API TLS destination must not contain symbolic links.' >&2
    exit 1
fi

install -d -o root -g 10001 -m 0750 "$certificate_directory"
install -o root -g root -m 0644 "$RENEWED_LINEAGE/fullchain.pem" "$certificate_directory/.fullchain.pem.new"
install -o root -g 10001 -m 0640 "$RENEWED_LINEAGE/privkey.pem" "$certificate_directory/.privkey.pem.new"
mv -fT "$certificate_directory/.fullchain.pem.new" "$certificate_directory/fullchain.pem"
mv -fT "$certificate_directory/.privkey.pem.new" "$certificate_directory/privkey.pem"

# Preserve an intentionally stopped service. Its next start loads these files.
if [ "$(docker inspect --format '{{.State.Running}}' "$api_container")" = true ]; then
    timeout 45 docker restart -t 20 "$api_container"
    python3 - <<'PY'
import json
import time
import urllib.request

for verification_attempt in range(3):
    try:
        with urllib.request.urlopen('https://kuuki-jp.com:8000/health', timeout=5) as response:
            if response.status != 200 or json.load(response) != {'status': 'ok'}:
                raise RuntimeError('Unexpected API health response')
        print('API TLS certificate deployed; verified HTTPS health: 200.')
        break
    except Exception:
        if verification_attempt == 2:
            raise
        time.sleep(2)
PY
fi
