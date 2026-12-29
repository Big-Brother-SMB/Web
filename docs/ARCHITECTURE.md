# Architecture

[Sommaire](README.md) · [Parcours et vérifications](FONCTIONNALITES.md)

Le navigateur charge des pages HTML, des feuilles CSS et du JavaScript. Le serveur repose sur le module HTTP de Node.js. Socket.IO gère les échanges interactifs et SQLite stocke les données de l’application.

```mermaid
flowchart LR
    Navigateur <-->|HTTP et Socket.IO| Serveur["Node.js · main.js"]
    Serveur --> Pages["Pages et ressources · sources/"]
    Serveur --> Modules["Logique applicative · server/"]
    Modules <-->|Lecture et écriture| SQLite
```

## Où trouver le code

| Élément | Rôle |
| --- | --- |
| [`main.js`](../main.js) | Démarre le serveur HTTP, initialise SQLite et raccorde les événements Socket.IO. |
| [`sources/`](../sources) | Pages et ressources du navigateur. Les écrans d’administration et d’association se trouvent dans `admin/` et `asso/`. |
| [`sources/share/`](../sources/share) | Gabarit HTML, menus et code partagés. |
| [`server/generatePage.js`](../server/generatePage.js) | Lit les ressources et assemble les pages à partir des fragments HTML. |
| [`server/functionsSocket.js`](../server/functionsSocket.js) et [`server/functionsSocketAdmin.js`](../server/functionsSocketAdmin.js) | Événements de l’espace utilisateur et de l’administration. |
| [`server/User.js`](../server/User.js) et [`server/functionsDB.js`](../server/functionsDB.js) | Comptes, sessions et accès aux données du foyer. |
| [`server/midi/`](../server/midi) | Calendrier des repas, gestion des menus, clôture des réservations et accès restauration. |
| [`server/initDB.js`](../server/initDB.js) | Création et migrations du schéma SQLite au démarrage. |
| [`tests/`](../tests) | Tests automatisés exécutés via le lanceur intégré à Node.js. |
| [`PyScan/`](../PyScan) et [`List/`](../List) | Outil Python utilisé pour les scans et scripts de traitement de listes. |

## Suivre une modification de bout en bout

1. **Affichage**. Pour `/midi`, le serveur assemble `midi.tete.html`, `midi.titre.html` et `midi.main.html` dans le gabarit `sources/share/model.html`. Le dossier `sources/midi/` contient aussi `midi.css` et `midi.js`. Certaines pages, dont l’accueil public, ont leur propre fichier HTML complet.
2. **Interaction**. Un clic peut déclencher un événement Socket.IO. Pour suivre l’échange, cherche le nom de l’événement dans le JavaScript de la page, puis dans le module serveur. La connexion Google et le portail de restauration passent par des requêtes HTTP.
3. **Données**. Le serveur contrôle les droits et applique les règles métier avant d’accéder à SQLite. La [configuration et la base locales](INSTALL.md#3-créer-une-configuration-locale) se trouvent dans le dossier parent du dépôt.

Le [service worker](../sources/sw.js) permet à certaines ressources de rester disponibles hors ligne. En cas d’écart entre le fichier modifié et le rendu, consulte le [dépannage du cache](TROUBLESHOOTING.md#modifications-invisibles-dans-le-navigateur).
