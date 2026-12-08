#!/usr/bin/env bash
set -euo pipefail

# Legion_Network — Script d'installation 1-clic pour Linux (Ubuntu / Debian / Raspberry Pi)
INSTALL_DIR="${1:-/opt/Legion_Network}"
SERVICE_USER="${SUDO_USER:-$USER}"
REPO_URL="https://github.com/hermannkeke007/Legion_Network.git"

echo "====================================================="
echo "  Legion_Network — Installation Linux & systemd"
echo "====================================================="

if ! command -v sudo >/dev/null 2>&1; then
  SUDO=""
else
  SUDO="sudo"
fi

echo "[1/5] Installation des paquets système..."
$SUDO apt-get update -y
$SUDO apt-get install -y git python3 python3-venv python3-pip nodejs npm iputils-ping traceroute iproute2 net-tools

echo "[2/5] Clonage / mise à jour dans ${INSTALL_DIR}..."
if [ -d "${INSTALL_DIR}/.git" ]; then
  $SUDO git -C "${INSTALL_DIR}" pull --ff-only
else
  $SUDO mkdir -p "$(dirname "${INSTALL_DIR}")"
  $SUDO git clone "${REPO_URL}" "${INSTALL_DIR}"
fi
$SUDO chown -R "${SERVICE_USER}:${SERVICE_USER}" "${INSTALL_DIR}"

echo "[3/5] Compilation du frontend React..."
cd "${INSTALL_DIR}/frontend"
npm install
npm run build

echo "[4/5] Installation du backend Python (.venv)..."
cd "${INSTALL_DIR}/backend"
python3 -m venv .venv
./.venv/bin/pip install --upgrade pip
./.venv/bin/pip install "fastapi>=0.115.0" "uvicorn[standard]>=0.32.0" "httpx>=0.27.0" "pydantic>=2.9.0" "paramiko>=3.5.0"

echo "[5/5] Création du service systemd legion-network..."
$SUDO tee /etc/systemd/system/legion-network.service >/dev/null <<EOF
[Unit]
Description=Legion_Network - Plateforme de Supervision IT & Reseau
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${SERVICE_USER}
WorkingDirectory=${INSTALL_DIR}/backend
ExecStart=${INSTALL_DIR}/backend/.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

$SUDO systemctl daemon-reload
$SUDO systemctl enable --now legion-network

IP_ADDR=$(hostname -I | awk '{print $1}')
echo ""
echo "====================================================="
echo "  Installation terminée !"
echo "  Interface Web : http://${IP_ADDR:-127.0.0.1}:8000"
echo "  Statut        : sudo systemctl status legion-network"
echo "====================================================="
