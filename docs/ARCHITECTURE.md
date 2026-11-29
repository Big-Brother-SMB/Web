# 🏗️ Architecture Technique du Projet

Ce document explique comment fonctionne l'application du Foyer Lycéen sous le capot : l'organisation des fichiers, le cheminement d'une requête entre le navigateur et le serveur `SMB-foyer`, ainsi que la structure de la base de données.

---

## 1. Vue d'ensemble (Le grand schéma)

Lorsqu'un élève se connecte sur **[https://foyerlycee.stemariebeaucamps.fr/](https://foyerlycee.stemariebeaucamps.fr/)**, sa demande traverse plusieurs couches logicielles sur le serveur Debian (`SMB-foyer`) :

```mermaid
graph LR
    A["🌐 Navigateur Élève"] <-->|"HTTPS / WebSockets"| B["🛡️ Apache <br/>Reverse Proxy"]
    B <-->|"HTTP local : 3000"| C["⚙️ Node.js<br/>main.js"]
    C <-->|"Requêtes SQL"| D[("🗄️ Base de données<br/>SQLite")]
    C --- E["🔐 code.json<br/>Clés & Secrets"]
    F["🔄 PM2"] -.->|"Surveille & Relance"| C
```

### En résumé, qui fait quoi ?
1. **Le Navigateur (Client)** : Affiche les pages HTML/CSS et exécute le JavaScript client situé dans `/sources`.
2. **Apache 2.4.67 (Le réceptionniste)** : Il reçoit toutes les connexions venant d'Internet (ports `80` et `443` HTTPS). Il gère le certificat de sécurité SSL et transfère discrètement les requêtes vers notre programme Node.js qui tourne en interne. Ce rôle s'appelle un **Reverse Proxy**.
3. **Node.js (Le cerveau)** : Exécute le fichier `main.js`. Il distribue les pages web, vérifie les droits d'accès et traite les actions des utilisateurs.
4. **Socket.io (Le talkie-walkie)** : Permet au serveur d'envoyer des données en direct aux utilisateurs *sans qu'ils aient besoin de recharger la page* (et inversement).
5. **SQLite (La mémoire)** : Une base de données stockée dans un simple fichier sur le disque du serveur. Node.js lit et écrit directement dedans via des requêtes SQL.
6. **PM2 (Le gardien)** : Un gestionnaire de processus qui fait tourner `main.js` en arrière-plan sur `SMB-foyer`. En cas de crash, PM2 relance l'application automatiquement.

---

## 2. Arborescence des fichiers du projet (`Web/`)

Voici l'organisation des fichiers dans le dépôt GitHub `Big-Brother-SMB/Web` :

```text
Web/
├── main.js                  # 🧠 Point d'entrée principal (Serveur Express + Socket.io + SQLite)
├── package.json             # 📦 Liste des bibliothèques (dépendances) et version du projet
├── package-lock.json        # 🔒 Versions exactes des dépendances installées
├── code.json                # 🔑 [NON VERSIONNÉ] Clés d'API, secrets et paramètres privés
├── main.db                  # 🗄️[NON VERSIONNÉ] Fichier de la base de données SQLite
├── .gitignore               # 🙈 Fichiers ignorés par Git (node_modules, code.json, .sqlite...)
│
└── sources/                 # 🎨 Fichiers publics envoyés au navigateur (Frontend)
    └── CODE DU SITE

```

> ⚠️ **Pourquoi `code.json` et la base `.db` sont-ils marqués `[NON VERSIONNÉ]` ?**  
> Ils sont listés dans `.gitignore` pour ne **jamais** être envoyés sur GitHub :
> - `code.json` contient des secrets (clés d'API, mots de passe, tokens) qui ne doivent pas être publics.
> - Le fichier `.sqlite` contient les vraies données des utilisateurs en ligne : on ne veut pas les écraser avec nos tests locaux !

---

## 3. Fonctionnement des échanges (Flux de données)

L'application utilise **deux mécanismes complémentaires** pour communiquer :

### A. Navigation classique (Requête HTTP via Express)
1. Le navigateur demande une adresse (ex: `https://foyerlycee.stemariebeaucamps.fr/[ROUTE_EXEMPLE]`).
2. Apache transmet la demande à Node.js (`main.js`).
3. Express traite la route, interroge **SQLite** si nécessaire, et renvoie la page HTML ainsi que les fichiers CSS/JS/images du dossier `/sources`.

### B. Échanges en temps réel (WebSockets via Socket.io)
1. Une fois la page affichée, le JavaScript client ouvre un tunnel permanent avec le serveur via `io()`.
2. **Exemple concret dans l'application** : `[DECRIRE_UNE_ACTION_TEMPS_REEL_DU_FOYER]`.
3. Le client envoie un signal : `socket.emit('[NOM_EVENEMENT]', données)`.
4. `main.js` capte ce signal avec `socket.on('[NOM_EVENEMENT]', ...)`, vérifie que les données sont valides, les enregistre dans SQLite si besoin, puis informe les clients connectés avec `io.emit(...)`.


---

## 4. Configuration sensible (`code.json`)

Le fichier `code.json` (placé à la racine du dossier `Web/`) contient la configuration privée de l'application.

> 🔒 **Règle d'or** : Ne mets **jamais** de vraies clés API, mots de passe ou tokens dans ce fichier de documentation ni dans un commit Git.