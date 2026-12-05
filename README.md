# Legion_Network — Plateforme de Supervision IT & Réseau (inspirée de Centreon)

Legion_Network est une application complète de supervision temps réel combinant un **backend Python (FastAPI + SQLite + WebSocket)** et un **frontend React + Vite + TypeScript + Tailwind CSS**.

## Fonctionnalités incluses

- **Sondes de supervision réelles + mode démo** :
  - **Ping ICMP** (latence RTA + perte de paquets)
  - **TCP** (vérification de port ouvert + temps de connexion)
  - **HTTP / HTTPS** (code HTTP attendu, temps de réponse, recherche de mot-clé)
  - **SNMP v1 / v2c** (moteur UDP BER/ASN.1 natif `GET` & `WALK` + modèles d'OID Cisco, FortiGate, MIB-II, Linux)
- **Moteur de polling style Centreon** :
  - États **OK / WARNING / CRITICAL / UNKNOWN** et **UP / DOWN**
  - Machine à états **SOFT / HARD** (`max_check_attempts`, `retry_interval`)
  - Gestion des **incidents**, **acquittements**, **commentaires** et **fenêtres de Downtime**
- **Graphiques historiques & Rapports SLA** :
  - Courbes interactives avec seuils Warning/Critical (1h / 6h / 24h / 7j)
  - Rapports de disponibilité SLA (24h / 7j / 30j), MTTR et **export CSV**
- **Notifications** :
  - Connecteurs **Discord**, **Slack**, **Microsoft Teams**, **Webhook JSON** et **E-mail SMTP** avec bouton de test et journal d'envoi

## Démarrage rapide (Application Bureau — 1 clic)

Double-cliquez sur **`Legion_Network.lnk`** (ou **`Legion_Network.bat`**) :
- Une **fenêtre bureau native Legion_Network** s'ouvre automatiquement avec le serveur FastAPI intégré.
- Pour **fermer proprement** l'application et le serveur : appuyez sur **`Ctrl + C`** (dans la console ou directement dans la fenêtre quand aucun texte n'est sélectionné), cliquez sur **Quitter (Ctrl+C)** en bas à gauche, ou fermez la fenêtre (`X`).

### Mode navigateur (optionnel)

Lancez `start.bat` (ou `.\start.ps1` dans PowerShell), puis ouvrez :
- **Console Web** : http://127.0.0.1:8000
- **Documentation OpenAPI** : http://127.0.0.1:8000/docs

## Développement (Frontend Vite + Hot Reload)

```powershell
# Terminal 1 : Backend API
cd backend
uv run uvicorn app.main:app --reload --port 8000

# Terminal 2 : Frontend React/Vite
cd frontend
npm run dev
```
