# Exploitation et versions

[Sommaire](README.md) · [Dépannage](TROUBLESHOOTING.md)

Le déploiement est réalisé par les mainteneurs habilités. Les accès et les paramètres propres à l’hébergement sont transmis par les canaux internes de l’équipe. Apache reçoit les requêtes HTTPS et les transmet à l’application Node.js. PM2 supervise le processus Node.js et ses journaux.

## Préparer une version

Le numéro affiché sur le site provient de `package.json`. Quand l’équipe prépare une version, elle choisit l’incrément selon les changements inclus.

| Incrément | Usage | Exemple |
| --- | --- | --- |
| `patch` | Correction compatible | `1.4.0` → `1.4.1` |
| `minor` | Fonctionnalité compatible | `1.4.0` → `1.5.0` |
| `major` | Changement incompatible | `1.4.0` → `2.0.0` |

1. Sur une branche dédiée, lance par exemple `npm version patch --no-git-tag-version`. Ajoute `package.json` et `package-lock.json` au commit de version et ouvre une [pull request](DEVELOPMENT.md#4-ouvrir-la-pull-request). [Documentation npm version](https://docs.npmjs.com/cli/version/)
2. Une fois la PR fusionnée, repère le commit de `main` qui sera déployé. Si l’équipe publie une release, associe le tag correspondant, par exemple `v1.4.1`, à ce commit. Dans **Releases → Draft a new release**, choisis le tag et résume les changements visibles par les utilisateurs. [Publier une release GitHub](https://docs.github.com/fr/repositories/releasing-projects-on-github/managing-releases-in-a-repository)

## Mettre en ligne

1. Identifie la révision à déployer et celle actuellement en service. Vérifie les résultats des tests et, en cas de migration, valide-la d’abord sur une base d’essai.
2. Avant le démarrage de la nouvelle version, sauvegarde la base SQLite et les fichiers persistants concernés. Utilise une sauvegarde cohérente de SQLite, par exemple l’API dédiée lorsqu’elle est en service. Conserve les sauvegardes dans le stockage privé prévu par l’équipe et vérifie leur restauration dans un environnement isolé. [Sauvegarde SQLite](https://www.sqlite.org/backup.html)
3. Installe la révision validée et ses dépendances depuis le fichier verrouillé avec `npm ci`. Redémarre le processus applicatif via PM2 en suivant la procédure interne.
4. Vérifie que le processus reste démarré, que les pages se chargent en HTTPS et que les échanges Socket.IO fonctionnent. Avec un compte autorisé, vérifie le parcours touché par la mise à jour et consulte les journaux si nécessaire.

## Revenir à une version précédente

Identifie le dernier commit fonctionnel et vérifie sa compatibilité avec la base et les fichiers actuels. Si une migration ou de nouvelles écritures ont eu lieu, évalue avec l’équipe comment conserver ces données avant toute restauration. Rétablis la révision validée et les dépendances correspondantes. Après redémarrage, refais les vérifications de mise en ligne.

En cas d’incident, transmets en privé aux mainteneurs l’heure, le symptôme, la version concernée et le résultat des premières vérifications. Si tu reprends un extrait de journal dans GitHub, retire les identifiants, les jetons et les données personnelles.
