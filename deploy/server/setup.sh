#!/usr/bin/env bash
# One-time preparation of an Ubuntu server for SGAMMER (docs/deployment.md#server-setup).
# Run once as root:
#
#   sudo bash setup.sh "ssh-ed25519 AAAA... github-actions-deploy"
#
# The argument is the PUBLIC half of the key GitHub Actions uses to log in. It installs Docker, creates
# the user "deploy" (who runs the containers), creates /opt/apps/sgammer/{proxy,staging,production} and
# opens the firewall for SSH and web (80, 443). Safe to run again, also on a server that already has
# Docker and the deploy user.
set -euo pipefail

DEPLOY_USER=${DEPLOY_USER:-deploy}
ROOT=${SGAMMER_ROOT:-/opt/apps/sgammer}
PUBLIC_KEY=${1:-}

[[ $EUID -eq 0 ]] || { echo "Run as root (sudo bash setup.sh ...)" >&2; exit 1; }
. /etc/os-release
[[ ${ID:-} == ubuntu ]] || echo "Warning: written for Ubuntu, this is ${PRETTY_NAME:-unknown}" >&2
step() { echo "==> $*"; }

step "System packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -y -q ca-certificates curl ufw unattended-upgrades

step "Docker"
if ! docker compose version >/dev/null 2>&1; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  codename=${UBUNTU_CODENAME:-$VERSION_CODENAME}
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $codename stable" > /etc/apt/sources.list.d/docker.list
  if apt-get update -q && apt-get install -y -q docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin; then
    echo "Docker installed from Docker's repository"
  else
    echo "Docker's repository has no packages for '$codename' yet; using Ubuntu's packages" >&2
    rm -f /etc/apt/sources.list.d/docker.list
    apt-get update -q
    apt-get install -y -q docker.io docker-compose-v2
  fi
fi
systemctl enable --now docker
docker compose version

step "User $DEPLOY_USER"
id "$DEPLOY_USER" >/dev/null 2>&1 || adduser --disabled-password --gecos "deploy" "$DEPLOY_USER"
usermod -aG docker "$DEPLOY_USER" # may run containers: treat this login like root
install -d -m 700 -o "$DEPLOY_USER" -g "$DEPLOY_USER" "/home/$DEPLOY_USER/.ssh"
keys="/home/$DEPLOY_USER/.ssh/authorized_keys"
touch "$keys"
if [[ -n $PUBLIC_KEY ]]; then
  [[ $PUBLIC_KEY =~ ^ssh-(ed25519|rsa)\  ]] || { echo "The argument does not look like a public SSH key" >&2; exit 1; }
  grep -qxF "$PUBLIC_KEY" "$keys" || echo "$PUBLIC_KEY" >> "$keys"
fi
chown "$DEPLOY_USER:$DEPLOY_USER" "$keys"
chmod 600 "$keys"

step "Folders in $ROOT"
install -d -o "$DEPLOY_USER" -g "$DEPLOY_USER" "$ROOT" "$ROOT/proxy" "$ROOT/staging" "$ROOT/production"

step "Firewall"
ssh_port=$(sshd -T 2>/dev/null | awk '/^port /{print $2; exit}')
ufw allow "${ssh_port:-22}/tcp" comment 'SSH'
ufw allow 80/tcp comment 'HTTP (certificates, redirect to HTTPS)'
ufw allow 443/tcp comment 'HTTPS'
ufw allow 443/udp comment 'HTTP/3'
ufw --force enable
ufw status

step "Automatic security updates"
dpkg-reconfigure -f noninteractive unattended-upgrades

cat <<DONE

Done. Still to do (docs/deployment.md#server-setup):
  1. DNS: point your domain (A record, and AAAA with IPv6) at this server.
  2. GitHub: add the secrets; then a push to "staging" or "main" deploys.
DONE
