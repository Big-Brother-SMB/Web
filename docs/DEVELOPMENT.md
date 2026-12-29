# Contribuer avec Git et GitHub

[Sommaire](README.md) · [Installation](INSTALL.md)

Git enregistre tes modifications sur ton ordinateur. GitHub héberge le dépôt partagé. Un **commit** enregistre un ensemble de modifications, une **branche** isole ton travail et une **pull request** (PR) propose de l’intégrer à `main`.

## 1. Choisir une tâche

Dans l’onglet **Issues** du dépôt, cherche d’abord si la tâche existe. Si une issue existe, indique que tu souhaites t’en charger. Sinon, ouvre **New issue** avec un titre précis. Pour un bug, décris les étapes, le résultat obtenu et le résultat attendu. Pour une évolution, décris le besoin et un exemple d’usage.

Utilise des exemples fictifs. Pour un problème de sécurité, utilise **Security → Report a vulnerability** si l’option est disponible, ou contacte les mainteneurs en privé. [Signalement privé sur GitHub](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/report-privately)

## 2. Créer une branche à jour

Dans le terminal, place-toi dans `Web`. `git status` te montre ta branche et les fichiers modifiés. Si une autre tâche est en cours, enregistre-la sur sa branche avant de changer de branche.

```bash
git status
git switch main
git pull --ff-only origin main
git switch -c docs/clarifier-installation
```

`origin` est le nom donné au dépôt distant lors du clonage. `--ff-only` met `main` à jour si Git peut avancer directement. Si la commande échoue parce que `main` a divergé, demande une relecture de l’état Git avant de poursuivre. Avec un fork, utilise les [commandes dédiées](#contribuer-depuis-un-fork).

## 3. Modifier, tester et enregistrer

1. Modifie les fichiers liés à la tâche. Consulte l’[architecture](ARCHITECTURE.md) pour trouver le bon dossier.
2. Pour une modification du code, lance les [tests automatisés](INSTALL.md#4-démarrer-et-vérifier) et vérifie le [parcours concerné](FONCTIONNALITES.md). Pour la documentation, relis le rendu et vérifie les liens et commandes concernés.
3. Relis tes changements avec `git diff`. Ajoute explicitement les fichiers voulus, puis relis ce qui sera enregistré avec `git diff --staged`. Vérifie que le contenu peut être public, y compris les exemples, captures et journaux.
4. Crée un commit et envoie ta branche vers GitHub. Voici l’exemple pour une modification de ce guide d’installation.

```bash
git diff
git add docs/INSTALL.md
git diff --staged
git commit -m "docs(installation): clarifier le premier démarrage"
git push -u origin docs/clarifier-installation
```

Au premier envoi, suis l’invite de connexion de ton gestionnaire d’identifiants GitHub. Tu peux utiliser Git Credential Manager ou GitHub CLI pour une connexion HTTPS. Avec `-u`, Git associe les branches locale et distante. Tu peux ensuite utiliser simplement `git push`. [Connexion Git à GitHub](https://docs.github.com/en/get-started/git-basics/caching-your-github-credentials-in-git)

## 4. Ouvrir la pull request

1. Sur GitHub, clique sur **Compare & pull request** après le push, ou sur **Pull requests → New pull request**.
2. Choisis `Big-Brother-SMB/Web` et `main` comme dépôt et branche **base**, puis ta branche comme **compare**. Depuis un fork, l’option **compare across forks** permet de choisir ton dépôt comme source.
3. Vérifie les fichiers affichés. Donne un titre clair, puis explique le changement et les vérifications faites. Si la PR résout l’issue n° 42, ajoute `Closes #42` à la description pour la fermer automatiquement après la fusion dans `main`.
4. Clique sur **Create pull request**, ou choisis **Create draft pull request** si le travail est en cours. Passe la PR à **Ready for review** quand elle est prête et demande une relecture via **Reviewers** si l’option est disponible. [Créer une pull request](https://docs.github.com/fr/pull-requests/how-tos/create-pull-requests/creating-a-pull-request)

Exemple de description.

```markdown
## Changement
Précise où placer le fichier de configuration locale.

## Vérification
Serveur démarré avec une base vide et page d’accueil affichée.

Closes #42
```

## 5. Relire, corriger et fusionner

- Ouvre **Files changed** pour relire les changements ligne par ligne et **Conversation** pour suivre les retours.
- Pour corriger la PR, travaille sur la même branche. Refais tes vérifications, crée un commit et utilise `git push`. GitHub met la PR à jour automatiquement.
- Si GitHub affiche des conflits avec `main`, suis le [guide de résolution](TROUBLESHOOTING.md#conflit-avec-main). Si des contrôles sont affichés, vérifie leur résultat. Indique toujours les tests effectués localement dans la PR.
- Après la relecture et les contrôles requis par GitHub, un mainteneur fusionne la PR. Il peut ensuite supprimer la branche sur GitHub. [Relecture et fusion d’une PR](https://docs.github.com/en/pull-requests/get-started/pull-request-quickstart)

Pour repartir sur une autre tâche, resynchronise ta branche locale `main`.

```bash
git switch main
git pull --ff-only origin main
```

Avec un fork, remplace `origin` par `upstream` dans cette commande. La publication d’une version suit le [guide d’exploitation](OPERATIONS.md).

## Contribuer depuis un fork

Un fork est une copie du dépôt sous ton compte GitHub. Utilise-le si tu n’as pas les droits pour pousser une branche sur le dépôt de l’équipe.

1. Clique sur **Fork** sur GitHub, puis copie l’URL HTTPS de ton fork via **Code**.
2. Dans ton dossier de travail, remplace `TON-PSEUDO` par ton identifiant GitHub et exécute ces commandes.

   ```bash
   git clone https://github.com/TON-PSEUDO/Web.git
   cd Web
   git remote add upstream https://github.com/Big-Brother-SMB/Web.git
   ```

3. Termine la [configuration de ton identité et l’installation](INSTALL.md#2-cloner-le-dépôt) en reprenant à `git config user.name`.
4. Pour créer chaque branche, récupère `main` depuis `upstream`. Envoie tes commits vers `origin`, ton fork, puis ouvre la PR vers `main` du dépôt de l’équipe. [Ouvrir une PR depuis un fork](https://docs.github.com/fr/pull-requests/how-tos/create-pull-requests/creating-a-pull-request-from-a-fork)

   ```bash
   git switch main
   git pull --ff-only upstream main
   git switch -c docs/clarifier-installation
   ```

## Conventions de nommage

Choisis un sujet court et descriptif. Pour les branches, utilise des minuscules, des tirets entre les mots et un préfixe suivi d’un slash. Les noms ci-dessous s’appliquent aux nouvelles branches.

| Préfixe | Usage | Exemple |
| --- | --- | --- |
| `feature/` | Fonctionnalité | `feature/filtrer-les-menus` |
| `bugfix/` | Correction | `bugfix/affichage-menu-mobile` |
| `hotfix/` | Correction urgente | `hotfix/affichage-accueil` |
| `docs/` | Documentation | `docs/clarifier-installation` |
| `refactor/` | Réorganisation du code | `refactor/calcul-creneaux` |
| `maintenance/` | Entretien technique | `maintenance/maj-dependances` |

Pour les commits, utilise `type: description` ou `type(périmètre): description`. Écris une description courte à l’infinitif. Un commit correspond à un changement cohérent. [Conventional Commits](https://www.conventionalcommits.org/fr/v1.0.0/)

| Type | Exemple |
| --- | --- |
| `feat` | `feat(midi): afficher le menu de la semaine` |
| `fix` | `fix(midi): corriger l’affichage du créneau` |
| `docs` | `docs(git): expliquer les conflits` |
| `test` | `test(midi): couvrir le dernier créneau` |
| `refactor` | `refactor(midi): réorganiser le calcul des dates` |
| `style`, `perf`, `build`, `ci`, `chore` | Formatage, performance, dépendances ou construction, automatisation, entretien divers |

Dans le code, choisis `camelCase` pour les variables et fonctions (`getMidiCalendar`), `PascalCase` pour les classes (`User`) et `MAJUSCULES_AVEC_UNDERSCORES` pour les constantes partagées. Suis le nommage du module pour ses fichiers. Les tests sont nommés `*.test.js`. Les fragments de page reprennent le nom du dossier, par exemple `midi.main.html`. Conserve les noms existants des routes, événements et colonnes utilisés par d’autres parties du projet.

## Écrire du code qui s’intègre au projet

- Reprends le style du fichier modifié. Utilise `const` quand la variable ne change pas et `let` quand elle est réaffectée.
- Valide les données et les droits côté serveur avant de lire ou modifier des données. Dans SQL, utilise des paramètres `?` pour les valeurs.
- Pour une migration SQLite, vérifie le démarrage avec une base vide et avec une ancienne base fictive. Pour un changement d’événement Socket.IO, vérifie ses usages côté client et côté serveur.
