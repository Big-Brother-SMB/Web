# Parcours et vérifications

[Sommaire](README.md) · [Architecture](ARCHITECTURE.md)

Utilise la configuration locale et des comptes de test autorisés. Pour une PR, vérifie le parcours modifié et indique le résultat dans la description.

| Parcours | Vérifications utiles |
| --- | --- |
| **Accueil et connexion** | Ouvrir la page publique sans session. Avec un compte de test, vérifier la connexion, la navigation et la déconnexion. |
| **Repas** | Consulter le menu et l’état du créneau. Pendant la période d’ouverture, choisir un repas, enregistrer la réservation et vérifier son état après rechargement. Tester la modification ou l’annulation si le changement les concerne. |
| **Permanences et lieux** | Consulter les créneaux, réserver un créneau ouvert avec un compte éligible, puis vérifier que la réservation s’affiche. Vérifier également le comportement pour un créneau fermé. |
| **Publications des associations** | Lire une publication, puis vérifier la création, la modification ou la suppression avec un compte de test disposant des droits de l’association. |
| **Gestion du foyer** | Selon la tâche, vérifier la gestion des créneaux, des menus ou des prêts avec le rôle prévu. Vérifier aussi l’affichage ou la réponse obtenue avec un compte aux droits plus limités. |
| **PyScan** | Vérifier le traitement d’un scan avec un poste de test, une configuration dédiée et une carte fictive. |

## Du menu au service de restauration

1. Le personnel prépare la carte et les options de repas. Les jours de repas habituels sont le lundi, le mardi, le jeudi et le vendredi.
2. Les élèves peuvent réserver à partir du lundi de la semaine précédente, selon l’état du créneau. La date limite est à 15 h le dernier jour de repas ouvert avant le service. Une fermeture peut avancer cette date limite.
3. La clôture traite les demandes et met à jour leur état. Vérifie que le statut affiché correspond au résultat et que les totaux de l’espace restauration reflètent les réservations retenues.
4. L’espace restauration donne accès à des totaux agrégés. Pour tester plusieurs rôles, utilise des comptes fictifs et une configuration de développement fournie par les mainteneurs.

Pour vérifier les fenêtres d’ouverture, les fermetures et les migrations, voir les [tests dédiés aux repas](../tests/midi.test.js). Pour les contrôles d’inscription aux repas, lieux et permanences, voir les [tests de réservation](../tests/reservationRules.test.js).
