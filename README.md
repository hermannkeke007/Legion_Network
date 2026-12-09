# Legion_Network — Plateforme de Supervision IT & Réseau

**Legion_Network** est une plateforme complète de supervision et d'automatisation réseau temps réel (inspirée de Centreon, GNS3 et EVE-NG) combinant un **backend Python (FastAPI + SQLite + WebSocket)** et un **frontend React + Vite + TypeScript + Tailwind CSS**.

Compatible **Windows** (application bureau native ou navigateur) et **Linux** (serveur web, VM, Raspberry Pi, service `systemd`).

> 📘 **Cours complet pas à pas (Installation → Carte → SSH → SLA → Notifications Gmail/Discord)** : [docs/GUIDE_COMPLET.md](docs/GUIDE_COMPLET.md)

![Tableau de bord Legion_Network](docs/screenshots/dashboard.png)

---

## Aperçu

### Carte Topologique Interactive (Mode Nuit / Mode Jour)
| Mode Nuit | Mode Jour |
| --- | --- |
| ![Carte topologique - mode nuit](docs/screenshots/topology.png) | ![Carte topologique - mode jour](docs/screenshots/topology-light.png) |

### Statut des Ressources & Rapports SLA
| Statut Ressources | Rapports SLA |
| --- | --- |
| ![Statut des ressources](docs/screenshots/resources.png) | ![Rapports SLA](docs/screenshots/sla.png) |

### Console SSH & Outils de Diagnostic
| Console SSH intégrée | Outils & Syslog |
| --- | --- |
| ![Console SSH](docs/screenshots/ssh.png) | ![Outils de diagnostic et Syslog](docs/screenshots/tools.png) |

> Captures réalisées avec les données de démonstration (`NETPULSE_DEMO_SEED=1`).

---

## Fonctionnalités incluses

- **Sondes de supervision réelles** :
  - **Ping ICMP** (latence RTA, perte de paquets, TTL)
  - **TCP** (vérification de port ouvert + temps de connexion)
  - **HTTP / HTTPS** (code HTTP attendu, latence, recherche de mot-clé)
  - **SNMP v1 / v2c** (moteur UDP BER/ASN.1 natif `GET` & `WALK` + modèles Cisco, MikroTik, FortiGate, MIB-II, Linux)
  - **SSL / TLS** (expiration des certificats) & **DNS** (résolution + latence)
- **Moteur de polling style Centreon** :
  - États **OK / WARNING / CRITICAL / UNKNOWN** et **UP / DOWN**
  - Machine à états **SOFT / HARD** (`max_check_attempts`, `retry_interval`)
  - Gestion des **incidents**, **acquittements**, **commentaires** et **fenêtres de Downtime**
- **Carte Topologique Interactive (style GNS3 / EVE-NG)** :
  - Icônes réseau vectorielles (Routeur, Switch, Firewall, Serveur, Cloud Internet, Switch L2 non supervisé)
  - Câblage physique **port à port** (étiquettes d'interfaces `Gig0/0`, `ether1`, `SFP1`…)
  - Sélection multiple au lasso (`glisser` / `Ctrl+A`) et déplacement de groupe
  - Panneau Inspecteur amovible et thème **Mode Jour / Mode Nuit**
- **Console SSH intégrée & Fenêtres Pop-up sur la Carte** :
  - Double-clic sur un équipement de la carte pour ouvrir une fenêtre SSH flottante redimensionnable et réductible (sans couper la session)
  - **Copier-coller natif** (`Ctrl+C`/`Ctrl+V`, clic droit façon PuTTY/EVE-NG, boutons Copier/Coller)
  - **Coffre-fort SSH chiffré AES (Fernet)** avec mémorisation / oubli par équipement, compatibilité Cisco IOS hérité et lancement PuTTY/OpenSSH 1 clic
- **Automatisation, Découverte & Sauvegardes** :
  - **Automatisation multi-routeurs en parallèle** (exécution de commandes SSH en lot)
  - **Sauvegardes de configurations & Diff visuel** (style Oxidized)
  - **Découverte CIDR automatique**, découverte d'interfaces IF-MIB et **OS Fingerprinting** multi-signaux (TTL, ARP/MAC OUI, bannières SSH/HTTP, SNMP)
  - **Boîte à outils diagnostic** (Traceroute, scan de ports, inspection SSL, DNS) + **Récepteur Syslog UDP** intégré (port `1514`)
- **Graphiques, Rapports SLA & Notifications** :
  - Courbes historiques (1h / 6h / 24h / 7j), rapports de disponibilité SLA + **export CSV**
  - Alertes **Discord**, **Slack**, **Microsoft Teams**, **Webhook JSON** et **E-mail SMTP**

---

## Prérequis

### Matériel minimum recommandé
- **CPU** : 1 cœur (x86_64 ou ARM64 / ARMv7)
- **RAM** : 256 Mo minimum (512 Mo recommandés pour le polling + sessions SSH simultanées)
- **Disque** : 500 Mo libres (code + dépendances + historique SQLite)

### Logiciels requis (Windows & Linux)
| Outil | Version minimale | Utilité |
| --- | --- | --- |
| **Git** | 2.x | Cloner le dépôt et mettre à jour |
| **Python** | **3.10+** (3.10 à 3.12 recommandés) | Backend FastAPI, polling, SNMP, SSH (`paramiko`) |
| **Node.js & npm** | **18+** (20 ou 22 LTS recommandés) | Compiler l'interface React (`frontend/dist`) |

### Prérequis spécifiques selon l'OS
- **Windows (10 / 11 / Server)** :
  - **Microsoft Edge WebView2 Runtime** *(déjà préinstallé sur Windows 10/11)* — requis uniquement pour le mode Application Bureau (`pywebview`).
  - **PuTTY** *(optionnel)* — uniquement si tu veux utiliser le bouton *« Ouvrir dans PuTTY »*.
- **Linux (Ubuntu / Debian / Raspberry Pi OS)** :
  - Paquets système : `python3`, `python3-venv`, `python3-pip`, `iputils-ping`, `traceroute`, `iproute2`, `net-tools` (pour `ping`, `traceroute` et lecture ARP).
  - En mode serveur Linux, **`pywebview` n'est pas nécessaire**.

### Ports réseau utilisés
| Port | Protocole | Service |
| --- | --- | --- |
| **8000** | TCP | Interface Web, API REST & WebSocket SSH |
| **1514** | UDP | Récepteur Syslog intégré (RFC 3164 / 5424) |
| **22 / 161** | Sortant TCP / UDP | Connexions SSH et requêtes SNMP vers tes équipements |

---

## Installation sur Windows

### 1. Cloner le projet
```powershell
git clone https://github.com/hermannkeke007/Legion_Network.git
cd Legion_Network
```

### 2. Installer le Backend Python
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install fastapi "uvicorn[standard]" httpx pydantic paramiko pywebview
cd ..
```
*(Si tu utilises [`uv`](https://docs.astral.sh/uv/), un simple `uv sync` dans `backend/` installe tout automatiquement.)*

### 3. Compiler le Frontend
```powershell
cd frontend
npm install
npm run build
cd ..
```

### 4. Lancer Legion_Network sur Windows
- **Mode Application Bureau (1 clic)** : double-clique sur **`Legion_Network.bat`** (ou crée un raccourci vers ce fichier).
  - Pour fermer proprement l'application et son serveur : **`Ctrl + C`** (hors terminal SSH), bouton **Quitter (Ctrl+C)** en bas à gauche, ou croix **`X`**.
- **Mode Navigateur Web** : lance **`start.bat`** (ou `.\start.ps1`), puis ouvre :
  - **Interface Web** : http://127.0.0.1:8000
  - **Documentation API (OpenAPI)** : http://127.0.0.1:8000/docs

---

## Installation sur Linux (Ubuntu / Debian / VM / Raspberry Pi)

### 1. Installer les prérequis système
```bash
sudo apt update
sudo apt install -y git python3 python3-venv python3-pip nodejs npm iputils-ping traceroute iproute2 net-tools
```
*(Si la version de Node.js fournie par `apt` est inférieure à 18, installe Node 20/22 LTS depuis [NodeSource](https://github.com/nodesource/distributions).)*

### 2. Cloner le projet et compiler le Frontend
```bash
git clone https://github.com/hermannkeke007/Legion_Network.git
cd Legion_Network

cd frontend
npm install
npm run build
cd ..
```

### 3. Installer le Backend Python (mode serveur, sans `pywebview`)
```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install --upgrade pip
pip install fastapi "uvicorn[standard]" httpx pydantic paramiko
```

### 4. Lancer le serveur
- **Accès local uniquement** :
  ```bash
  .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000
  ```
- **Accès depuis le LAN ou un VPN (WireGuard / MikroTik Back To Home / Tailscale)** :
  ```bash
  .venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000
  ```
  Puis ouvre `http://<IP-DU-SERVEUR>:8000` dans ton navigateur.

### 5. Démarrage automatique 24h/24 (Service `systemd` — recommandé sur Linux)
Crée le fichier `/etc/systemd/system/legion-network.service` (adapte `User` et les chemins selon ton dossier d'installation) :

```ini
[Unit]
Description=Legion_Network - Plateforme de Supervision IT & Reseau
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=ubuntu
WorkingDirectory=/opt/Legion_Network/backend
ExecStart=/opt/Legion_Network/backend/.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

Puis active et démarre le service :
```bash
sudo systemctl daemon-reload
sudo systemctl enable --now legion-network
sudo systemctl status legion-network
```

---

## Accès à distance sécurisé & HTTPS

> ⚠️ **Sécurité** : active l'authentification (bouton **Sécurité** dans la barre supérieure, avec rôles RBAC `admin` / `operator` / `viewer`) et ne fais **jamais** de redirection de port (NAT) directe du port `8000` sur Internet sans HTTPS.

### Déploiement HTTPS en 1 commande (Docker + Caddy inclus)
Le dépôt inclut [`Caddyfile`](Caddyfile) et [`docker-compose.https.yml`](docker-compose.https.yml) avec support natif des WebSockets (`/ws` et `/ws/ssh`) et renouvellement automatique Let's Encrypt :
```bash
LEGION_DOMAIN=noc.monentreprise.com docker compose -f docker-compose.https.yml up -d --build
```
*(Pour un réseau local sans domaine public, décommente `tls internal` dans `Caddyfile` et indique `LEGION_DOMAIN=https://<IP-SERVEUR>`.)*

Autres méthodes recommandées pour l'accès distant :
1. **VPN WireGuard / MikroTik Back To Home** : connecte-toi à ton VPN routeur puis ouvre `https://<IP-LAN-du-serveur>`.
2. **Tailscale** : installe Tailscale sur le serveur et sur tes appareils.
3. **Nginx + Certbot** : voir le guide complet étape par étape dans [`docs/GUIDE_COMPLET.md`](docs/GUIDE_COMPLET.md) (Module 13).

### Guide complet d'utilisation
Consulte [**`docs/GUIDE_COMPLET.md`**](docs/GUIDE_COMPLET.md) pour le manuel détaillé (13 modules) : installation, découverte réseau, carte topologique + CDP/LLDP, sondes BGP/OSPF, Telegram/SMTP/Discord + escalade N1→N2, gouvernance RBAC + Journal d'Audit + maintenances récurrentes, templates SSH `{{ hostname }}`, sauvegarde chiffrée `.legionbak` + SFTP 3-2-1, et mise en place HTTPS.

---

## Données persistantes & Variables d'environnement

Toutes les données sont stockées dans `backend/data/` (à sauvegarder régulièrement et à ne jamais committer sur Git) :
- `backend/data/netpulse.db` — base SQLite (hôtes, services, carte topologique, historique, incidents, SLA)
- `backend/data/.vault.key` — clé de chiffrement AES du coffre SSH

| Variable | Valeur par défaut | Description |
| --- | --- | --- |
| `NETPULSE_DB_PATH` | `backend/data/netpulse.db` | Chemin personnalisé vers la base SQLite |
| `NETPULSE_DEMO_SEED` | `0` (désactivé) | Mettre à `1` pour injecter des hôtes de démonstration si la base est vide |
| `NETPULSE_DISABLE_POLLER` | `0` | Mettre à `1` pour désactiver le moteur de polling et le serveur Syslog |

---

## Développement (Hot Reload & Tests)

```powershell
# Terminal 1 : Backend API (auto-reload)
cd backend
.\.venv\Scripts\uvicorn app.main:app --reload --port 8000

# Terminal 2 : Frontend React / Vite
cd frontend
npm run dev
```

Lancer les tests API backend :
```powershell
cd backend
.\.venv\Scripts\pytest
```
