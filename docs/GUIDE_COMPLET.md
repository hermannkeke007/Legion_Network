# Cours Complet — Legion_Network : De l'Installation à la Supervision & aux Alertes

Ce guide pratique couvre **toute la prise en main de Legion_Network**, depuis l'installation sur Windows ou Linux jusqu'à la cartographie réseau, l'accès SSH, les rapports SLA (CSV/PDF) et la configuration complète des **notifications par e-mail (SMTP Gmail) et Webhooks**.

---

## Architecture globale de Legion_Network

```mermaid
flowchart LR
    U["Navigateur / App Bureau (pywebview)"] <-->|HTTP & WebSocket :8000| API["Backend FastAPI + Uvicorn"]
    API <--> DB[("SQLite netpulse.db + Coffre AES .vault.key")]
    API <--> POL["Moteur Poller (SOFT -> HARD)"]
    API <--> SYS["Récepteur Syslog UDP :1514"]
    POL -->|Ping, TCP, HTTP, SNMP, SSL, DNS| EQ["Routeurs, Switchs, Serveurs"]
    API <-->|SSH interactif / Automatisation| EQ
    POL -->|Transitions HARD| NOTIF["Notifieur (Gmail SMTP, Discord, Slack, Teams)"]
```

---

## Module 1 — Prérequis

### Matériel minimum
- **CPU** : 1 cœur (`x86_64` ou `ARM`)
- **RAM** : 256 Mo minimum (**512 Mo recommandés**)
- **Disque** : 500 Mo libres

### Logiciels requis
| Outil | Version minimale | Rôle |
| --- | --- | --- |
| **Git** | 2.x | Cloner et mettre à jour le projet |
| **Python** | **3.10+** (3.10–3.12) | Backend FastAPI, polling, SNMP, SSH, PDF |
| **Node.js & npm** | **18+** (20/22 LTS) | Compiler l'interface React (`frontend/dist`) |
| **Edge WebView2** *(Windows)* | Préinstallé Win 10/11 | Fenêtre Bureau native (`pywebview`) |
| **Outils réseau** *(Linux)* | `iputils-ping`, `traceroute`, `iproute2`, `net-tools` | Ping, Traceroute, table ARP |

### Ports réseau
| Port | Protocole | Usage |
| --- | --- | --- |
| `8000` | TCP | Interface Web, API REST & WebSocket SSH |
| `1514` | UDP | Récepteur Syslog intégré (Cisco, MikroTik, FortiGate, Linux) |
| `22` / `161` | Sortant TCP / UDP | SSH et SNMP vers tes équipements supervisés |

---

## Module 2 — Installation (Windows & Linux)

### A. Installation sur Windows (Application Bureau 1-clic)

1. **Cloner le dépôt** :
   ```powershell
   git clone https://github.com/hermannkeke007/Legion_Network.git
   cd Legion_Network
   ```
2. **Installer le backend Python** :
   ```powershell
   cd backend
   python -m venv .venv
   .\.venv\Scripts\Activate.ps1
   pip install fastapi "uvicorn[standard]" httpx pydantic paramiko pywebview
   cd ..
   ```
3. **Compiler le frontend React** :
   ```powershell
   cd frontend
   npm install
   npm run build
   cd ..
   ```
4. **Lancer l'application** :
   - **Mode Bureau natif** : double-clique sur **`Legion_Network.bat`** (fermeture propre via `Ctrl+C` hors terminal, bouton **Quitter**, ou croix `X`).
   - **Mode Navigateur Web** : lance **`start.bat`** puis ouvre http://127.0.0.1:8000.

### B. Installation sur Linux (Ubuntu / Debian / VM / Raspberry Pi — 24h/24)

1. **Installer les prérequis système** :
   ```bash
   sudo apt update
   sudo apt install -y git python3 python3-venv python3-pip nodejs npm iputils-ping traceroute iproute2 net-tools
   ```
2. **Cloner et compiler le frontend** :
   ```bash
   git clone https://github.com/hermannkeke007/Legion_Network.git
   cd Legion_Network/frontend
   npm install && npm run build
   ```
3. **Installer le backend (mode serveur, sans `pywebview`)** :
   ```bash
   cd ../backend
   python3 -m venv .venv
   source .venv/bin/activate
   pip install --upgrade pip
   pip install fastapi "uvicorn[standard]" httpx pydantic paramiko
   ```
4. **Démarrer en service `systemd` (24h/24 au boot)** :
   Crée `/etc/systemd/system/legion-network.service` :
   ```ini
   [Unit]
   Description=Legion_Network Supervision IT & Reseau
   After=network-online.target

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
   Puis active-le :
   ```bash
   sudo systemctl daemon-reload
   sudo systemctl enable --now legion-network
   ```

---

## Module 3 — Ajouter tes équipements (Hôtes & Découverte)

### Méthode 1 : Ajout manuel (Hôtes & Inventaire)
1. Va dans **Hôtes & Inventaire → + Ajouter un hôte**.
2. Renseigne le **Nom** (ex. `Router_Core`) et l'**Adresse IP** (ex. `10.0.0.200`).
3. Clique sur le bouton **`OS`** à côté de l'IP pour lancer l'**OS Fingerprinting** automatique (TTL, ARP/MAC, bannières SSH/HTTP, SNMP).
4. Choisis un **Template** (ex. *Générique Ping ICMP*, *Routeur/Switch Cisco*, *Serveur Linux*, *Firewall*) et un **Groupe**.
5. *(Optionnel)* Saisis directement l'**utilisateur / mot de passe SSH** de cet équipement : il sera chiffré en **AES (Fernet)** dans le coffre local (`backend/data/.vault.key`).

### Méthode 2 : Découverte automatique d'un sous-réseau (CIDR)
1. Va dans **Découverte Réseau**.
2. Entre ton réseau au format CIDR (ex. `10.0.0.0/24` ou `192.168.1.0/24`) et lance le scan.
3. Legion_Network détecte les équipements vivants, leur OS et leur constructeur (OUI MAC), puis te permet de les importer en **1 clic**.
4. Tu peux aussi lancer la **Découverte d'interfaces SNMP (IF-MIB)** pour importer les ports d'un routeur/switch.

---

## Module 4 — Comprendre les Sondes, Seuils & Délais

Legion_Network embarque 6 types de sondes réelles :
- **Ping ICMP** : disponibilité, perte de paquets (%), latence RTA (`ms`), TTL.
- **TCP** : vérification de port ouvert (ex. `22`, `80`, `443`, `5432`).
- **HTTP / HTTPS** : code retour HTTP, temps de réponse, recherche de mot-clé.
- **SNMP v1 / v2c** : interrogation d'OIDs (CPU, RAM, uptime, trafic interfaces Cisco / MikroTik / FortiGate / Linux).
- **SSL / TLS** : nombre de jours avant expiration du certificat.
- **DNS** : résolution de nom de domaine + vérification d'IP attendue.

### Cycle de vie d'un incident (Machine à états SOFT → HARD)
```mermaid
stateDiagram-v2
    [*] --> OK
    OK --> SOFT_ERROR: 1er check en erreur
    SOFT_ERROR --> OK: Retour normal (pas d'alerte)
    SOFT_ERROR --> SOFT_ERROR: Retry toutes les 10s (2/3)
    SOFT_ERROR --> HARD_INCIDENT: 3e echec consecutif (3/3)
    HARD_INCIDENT --> OK: Retablissement -> Mail RECOVERY
```

- **Intervalle normal (`check_interval`)** : `30 s` par défaut (réglable de `5 s` à `3600 s`).
- **Retry en cas d'erreur (`retry_interval`)** : `10 s` × `3 tentatives` (`max_check_attempts = 3`) avant de confirmer un incident `HARD`.
- **Seuils Ping par défaut** : `Warning = 600 ms`, `Critical = 1500 ms` (adaptés au LAN et au VPN). Un équipement n'est marqué **`DOWN`** que si le ping échoue à **100 %** (injoignable / timeout).

---

## Module 5 — Maîtriser la Carte Topologique Interactive

Va dans **Carte Réseau** (mode **Jour / Nuit** disponible en haut à droite).

| Action | Geste / Bouton |
| --- | --- |
| **Sélectionner un équipement** | Clic gauche simple |
| **Déplacer un équipement** | Clic gauche + glisser (> 6 px) |
| **Sélectionner plusieurs équipements** | Glisser un rectangle (lasso) dans le vide, `Ctrl + clic`, ou **`Ctrl + A`** |
| **Ouvrir l'Inspecteur & Ports** | **Clic droit** sur un équipement (ou bouton **Inspecteur** en haut) |
| **Ouvrir le terminal SSH Pop-up** | **Double-clic** sur un équipement |
| **Zoomer / Dézoomer le plan** | **`Ctrl + Molette`** (ou boutons **`−` / `100%` / `+`** en bas à droite) |
| **Déplacer la vue (Pan)** | **Clic molette** ou **`Alt + clic gauche`** + glisser |
| **Ajouter un nuage Internet** | Bouton **`+ Cloud Internet`** |
| **Ajouter un Switch L2 non supervisé** | Bouton **`+ Switch L2 / Non supervisé`** |
| **Câbler port à port** | Bouton **`Relier 2 équipements`** (ou cliquer sur un port libre dans l'Inspecteur) |

---

## Module 6 — Console SSH, Pop-up & Automatisation

### Terminal SSH Pop-up (depuis la Carte) & Console SSH
- Double-clique sur un routeur sur la carte : si ses identifiants sont mémorisés, la connexion démarre **automatiquement**.
- **Raccourcis clavier & souris dans le terminal** :
  - **Copier** : sélectionner + **`Ctrl + C`** (ou **`Ctrl + Shift + C`**), **clic droit** avec sélection, ou bouton **Copier**. *(Sans sélection, `Ctrl + C` envoie `^C` au routeur).*
  - **Coller** : **`Ctrl + V`** (ou **`Ctrl + Shift + V`**), **clic droit** sans sélection, ou bouton **Coller** (compatible blocs multi-lignes Cisco/MikroTik/Linux).
- La fenêtre pop-up est **déplaçable**, **redimensionnable librement** (bords droit, bas et coin) et **réductible (`−`) sans couper la session SSH**.
- Pour supprimer un mot de passe enregistré : bouton **Oublier MDP** (ou dans l'Inspecteur / fiche hôte).

### Automatisation multi-routeurs & Backups
- **Automatisation** : sélectionne plusieurs équipements, saisis une liste de commandes (`show ip int brief`, `show version`, etc.) et exécute-les **en parallèle** avec export du rapport `.txt`.
- **Configs & Backups** : sauvegarde automatique de `show running-config` / `/export` et **comparaison visuelle (Diff)** entre deux versions.

---

## Module 7 — Outils de Diagnostic & Syslog

Dans **Outils & Syslog** :
- **Diagnostic Réseau** : Traceroute, Scan de 26 ports courants, Inspecteur de certificat SSL/TLS, Requête DNS.
- **Récepteur Syslog temps réel (UDP `1514`)** : pointe tes routeurs vers `<IP-de-Legion_Network>` port **`1514/UDP`** :
  - *Cisco IOS* : `logging host <IP> transport udp port 1514`
  - *MikroTik RouterOS* : `/system logging action add name=legion target=remote remote=<IP> remote-port=1514`

---

## Module 8 — Incidents, Maintenance & Rapports SLA (CSV / PDF)

1. **Incidents & Downtime** :
   - Clique sur un service en erreur (dans **Statut Ressources** ou **Tableau de bord**) pour ouvrir le tiroir latéral :
     - **Forcer un check** immédiat.
     - **Acquitter (Ack)** : confirme que l'équipe traite l'incident et stoppe les alertes.
     - **Maintenance (Downtime)** : suspend les alertes pendant une durée définie (ex. `60 min`).
2. **Rapports SLA** :
   - Choisis la période (**`24h`**, **`7 jours`**, **`30 jours`**) et ton objectif (**`99.0%`**, **`99.5%`**, **`99.9%`**).
   - **Export CSV** : format `;` + UTF-8 BOM + virgule décimale (s'ouvre directement en colonnes propres dans **Excel français**).
   - **Export PDF** : rapport exécutif A4 paysage prêt à être envoyé par mail ou archivé.

---

## Module 9 — Configuration complète des Services de Notification

Va dans le menu **Notifications → + Nouveau Canal**.

### Option A — Configurer les alertes par E-mail (Gmail SMTP)

> **Important :** Google bloque ton mot de passe Gmail habituel en SMTP. Tu dois utiliser un **Mot de passe d'application (16 caractères)**.

1. **Activer la Validation en 2 étapes** sur ton compte Google : https://myaccount.google.com/security
2. **Générer un mot de passe d'application** :
   - Ouvre https://myaccount.google.com/apppasswords
   - Nom de l'application : `Legion_Network` → **Créer**
   - Copie le code de **16 lettres** affiché (ex. `abcd efgh ijkl mnop`).
3. **Remplir le formulaire dans Legion_Network** :
   - **Nom du canal** : `Alertes Gmail`
   - **Type de connecteur** : `E-mail (SMTP)`
   - **Serveur SMTP** : `smtp.gmail.com`
   - **Port SMTP** : `587` *(STARTTLS)* ou `465` *(SSL)*
   - **Destinataire (To)** : adresse qui recevra les alertes (peut être ta propre adresse Gmail)
   - **Utilisateur SMTP** : **ton adresse Gmail complète** (celle du mot de passe d'application)
   - **Mot de passe** : colle les **16 caractères** générés
   - Coche **`WARNING`**, **`CRITICAL`**, **`RECOVERY (OK)`** selon tes besoins → **Enregistrer le canal**.
4. **Tester** : clique sur **`Tester`** → vérifie dans ta boîte de réception que l'e-mail HTML **Legion_Network** arrive bien et que la ligne apparaît en vert dans **Historique des envois**.

### Option B — Configurer Discord / Slack / Microsoft Teams / Webhook
- **Discord** : dans ton serveur Discord → *Paramètres du salon → Intégrations → Webhooks → Nouveau Webhook → Copier l'URL*, puis colle-la dans Legion_Network (`Type : Discord Webhook`) → **Enregistrer** → **Tester**.
- **Slack / Teams / Webhook JSON** : même principe avec l'URL Incoming Webhook correspondante.

### Quand les alertes partent-elles automatiquement ?
- **1 alerte** lorsqu'un service passe en **`HARD CRITICAL`** ou **`HARD WARNING`** (après 3 checks consécutifs en erreur).
- **1 alerte** de **`RECOVERY`** lorsque le service revient à **`OK`**.
- **Aucun spam** tant que l'état ne change pas, ou si l'incident est acquitté / en maintenance.

---

## Module 10 — Accès à distance sécurisé & Sauvegarde des données

### Accéder à Legion_Network de n'importe où
> ⚠️ **Ne fais jamais de redirection de port (NAT) directe du port `8000` sur Internet.**

Privilégie toujours un tunnel chiffré :
1. **VPN WireGuard / MikroTik Back To Home** : active ton VPN depuis ton téléphone/PC portable puis ouvre `http://<IP-LAN-serveur>:8000`.
2. **Tailscale** : installe Tailscale sur le serveur et sur tes appareils, puis accède via l'IP privée `100.x.y.z:8000`.

### Sauvegarder ton installation
Pour sauvegarder ou migrer **Legion_Network** vers un autre PC/serveur, il suffit de copier ces **2 fichiers** (gardés hors Git par sécurité) :
- `backend/data/netpulse.db` *(inventaire, carte, câblages, historique, SLA, canaux de notification)*
- `backend/data/.vault.key` *(clé de chiffrement AES du coffre SSH)*
