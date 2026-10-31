#!/usr/bin/env bash
# Portainer — a Docker-Desktop-style GUI for the containers on the AWS demo host (API, database, pgAdmin):
# status, live logs, CPU/memory, a terminal into each container, restart/stop.
#   scripts/portainer.sh   start Portainer on the host → open http://localhost:9000 (Ctrl-C stops it again)
#
# Listens on the host's 127.0.0.1 only and is reached through an SSM tunnel; nothing is opened to the
# internet. Log in as "admin"; the password is in Parameter Store: /sbpdcl/portainer-password.
# Portainer can control every container on the host, so treat that password like the server itself.
set -euo pipefail
source "$(dirname "$0")/_aws.sh"
IMAGE=portainer/portainer-ce:2.45.2

aws ssm get-parameter --name /sbpdcl/portainer-password >/dev/null 2>&1 || {
  aws ssm put-parameter --name /sbpdcl/portainer-password --type SecureString --value "$(openssl rand -base64 18 | tr -d '/+=')" >/dev/null
  echo "  created /sbpdcl/portainer-password"
}

echo "▶ Starting Portainer on $INSTANCE"
run "$(cat <<HOST
set -e
D=/var/lib/sbpdcl/portainer
mkdir -p \$D/data
umask 077
aws ssm get-parameter --region $REGION --name /sbpdcl/portainer-password --with-decryption --query Parameter.Value --output text | tr -d '\n' > \$D/admin-password
if ! docker ps --format '{{.Names}}' | grep -qx sbpdcl-portainer; then
  docker rm -f sbpdcl-portainer >/dev/null 2>&1 || true
  docker run -d --name sbpdcl-portainer --restart no --memory 128m -p 127.0.0.1:9000:9000 \
    -v /var/run/docker.sock:/var/run/docker.sock -v \$D/data:/data -v \$D/admin-password:/admin-password:ro \
    $IMAGE --admin-password-file /admin-password --http-enabled >/dev/null
fi
for i in \$(seq 1 40); do curl -sf -o /dev/null http://127.0.0.1:9000/api/system/status && break; sleep 3; done
curl -sf -o /dev/null http://127.0.0.1:9000/api/system/status && echo "Portainer is up" || { docker logs --tail 20 sbpdcl-portainer; exit 1; }
HOST
)"

serve 9000 Portainer "docker rm -f sbpdcl-portainer >/dev/null; echo stopped"
