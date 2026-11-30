# 🏫 Foyer Lycée SMB — Sainte-Marie Beaucamps (SMB)

> **Application web officielle du foyer des lycéens de Sainte-Marie Beaucamps**  
> Développée et maintenue par l'équipe informatique du lycée (**Organisation GitHub : `Big-Brother-SMB`**).

---

## 📖 À propos du projet

**Foyer Lycée SMB** est une application web accessible à l'adresse **[https://foyerlycee.stemariebeaucamps.fr/](https://foyerlycee.stemariebeaucamps.fr/)**.  
Elle a pour objectif de **servire d'interface entre le personnel et les lycéens ainsi que de permettre des réservations**.


## 🛠️ Technologies utilisées

Le projet repose sur une architecture **Fullstack JavaScript** légère et réactive :

| Couche | Technologie | Version / Détails | Rôle dans le projet |
| :--- | :--- | :--- | :--- |
| **Frontend** | HTML5, CSS3, JS (ES6) | Dossier `/sources` | Interface affichée dans le navigateur des élèves |
| **Backend** | [Node.js](https://nodejs.org/) + [Express](https://expressjs.com/) | Node `v20.3.1` (`main.js`) | Serveur web gérant les routes, la logique et la sécurité |
| **Temps réel** | [Socket.io](https://socket.io/) | WebSockets | Échanges instantanés entre le serveur et les visiteurs |
| **Base de données** | [SQLite](https://www.sqlite.org/) | Fichier `.sqlite` local | Stockage des données du foyer sans serveur externe |
| **Serveur Web** | [Apache2](https://httpd.apache.org/) | `Apache/2.4.67` (Debian) | Reverse Proxy (gestion du domaine et du HTTPS) |
| **Gestionnaire** | [PM2](https://pm2.keymetrics.io/) | Process Manager | Maintien de l'application en ligne 24h/24 et journaux (logs) |

---

## 📚 Documentation du projet

Pour comprendre, installer ou maintenir l'application, consulte les guides dédiés :

1. **[📥 Guide d'Installation (`INSTALL.md`)](./docs/INSTALL.md)** : Installer le projet sur ton ordinateur pour développer en local.
2. **[🏗️ Architecture Technique (`ARCHITECTURE.md`)](./docs/ARCHITECTURE.md)** : Comprendre comment fonctionnent le serveur, la base de données et les échanges de données.
3. **[🛠️ Guide de Développement (`DEVELOPMENT.md`)](./docs/DEVELOPMENT.md)** : Règles de code, gestion des branches Git et conventions de commits.
4. **[⚙️ Guide d'Exploitation (`OPERATIONS.md`)](./docs/OPERATIONS.md)** : Administrer le serveur `SMB-foyer`, déployer une mise à jour et gérer les sauvegardes.
5. **[🚑 Dépannage (`TROUBLESHOOTING.md`)](./Tdocs/ROUBLESHOOTING.md)** : Résoudre les erreurs courantes en local ou en production.

---

## 🚀 Démarrage rapide (Développeurs)

Si ton environnement local est déjà installé (voir [`INSTALL.md`](./docs/INSTALL.md)) :

```bash
# 1. Récupérer la dernière version du code
git pull origin main

# 2. Installer les dépendances si besoin
npm install

# 3. Lancer le serveur de développement
node main.js
```
Ouvre ensuite ton navigateur sur **`http://localhost:3000`**.

---

## 👥 Équipe & Liens utiles

- **Site en ligne** : [https://foyerlycee.stemariebeaucamps.fr/](https://foyerlycee.stemariebeaucamps.fr/)
- **Dépôt GitHub** : `https://github.com/Big-Brother-SMB/Web`
- **Responsables / Mainteneurs actuels** : `CrystalTime0, remic59, Daxirozz` ou Voir le serveur Discord