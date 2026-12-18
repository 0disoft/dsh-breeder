# dsh-breeder

[English](README.md) · [한국어](README.ko.md) · [简体中文](README.zh-Hans.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · [Français](README.fr.md)

dsh-breeder est un plugin expérimental DeepSeek Harness permettant de comparer des stratégies de tâches sur une même requête. Il vous aide à choisir une méthode de révision, à examiner les compromis et à valider les résultats sur de nouvelles tâches avant d'utiliser quoi que ce soit dans un projet.

## Installation depuis les sources

Utilisez Bun et une version de bureau DeepSeek Harness compatible. Depuis la racine du dépôt, exécutez `bun install --frozen-lockfile` puis `bun run pack:plugin`. Dans Harness, installez le fichier `.cache/dsh-breeder-<version>.tgz` généré en tant que plugin local, redémarrez et ouvrez une session de projet.

## Premiers pas

Le plugin nécessite une session de projet ouverte. Exécutez `/breeder` pour ouvrir le gestionnaire. `/breeder demo` rejoue des données intégrées hors ligne et ne constitue pas une mesure réelle de performance. Vous pouvez également exécuter `bun run ui` pour une interface autonome.

Les fonctionnalités expérimentales et les politiques d'approbation se gèrent avec les commandes `/breeder` dans la conversation. Ouvrez **Settings → Breeder** pour voir la dernière instruction système de la session en cours, les instructions par défaut intégrées (actuellement vides dans cette version) et les notes de comparaison de révision. Les modifications des valeurs par défaut intégrées automatiques s'appliquent à partir du tour de conversation suivant. La dernière instruction est conservée en mémoire pendant jusqu'à 100 sessions et est perdue au redémarrage.

## Commandes de révision de texte

| Commande | Ce qu'elle fait | Coût |
| --- | --- | --- |
| `/breeder review <request>` | Rédige un brouillon plus une révision indépendante, puis une révision si nécessaire. Confirmez avec `/breeder review confirm <code>` dans les 2 minutes dans la même session de projet. | Jusqu'à 3 appels au modèle |
| `/breeder review --auto <request>` | Des règles locales décident si la révision s'exécute. Les invites jusqu'à 300 caractères classées comme une transformation de phrase sur une seule ligne font 1 appel. Les nombres, le code, les contraintes ou l'incertitude utilisent le flux de 2 à 3 appels. | 1 à 3 appels |
| `/breeder review --compare <request>` | Exécute toujours-révision et compare sa réponse et son utilisation avec le chemin conditionnel sur le même brouillon. | Jusqu'à 3 appels |
| `/breeder review --rate <code> <rating>` | Note une comparaison. Les notes sont `both`, `full`, `auto` ou `neither`. Des réponses identiques n'autorisent que `both` ou `neither`. | Aucun appel au modèle |
| `/breeder review --stats` | Affiche les statistiques de comparaison terminées et les notes des utilisateurs pour la session et le projet en cours. | Aucun appel au modèle |
| `/breeder review --clear` | Efface les statistiques de la portée en cours. | Aucun appel au modèle |

Les demandes de révision doivent comporter 4 000 caractères ou moins. Le compte doit avoir un modèle explicitement attribué à V4.1 Flash 1214. La révision ne lit pas la conversation précédente ni les fichiers du projet, ne modifie pas de fichiers et n'exécute pas de tests. La demande et le brouillon sont envoyés au modèle, et les commentaires de révision sont également envoyés pour une révision. Une révision n'est pas réexaminée. Les appels déjà lancés peuvent entraîner une utilisation du compte.

## Confidentialité et limites

Le texte des demandes et les réponses ne sont pas stockés dans les statistiques. Les statistiques de comparaison sont conservées en mémoire uniquement pour jusqu'à 100 combinaisons session-projet, chacune avec les 100 dernières entrées, et disparaissent à la fermeture du plugin. Settings affiche les comparaisons pour la session et le projet en cours, 10 à la fois. Les vues de comparaison de révision dans Settings n'appellent pas de modèle et n'envoient pas le contenu des réponses à l'écran des paramètres.

## Valider avant utilisation

Le plugin n'évalue pas automatiquement la qualité et n'approuve pas de politique de déploiement. Expérimentez librement, comparez les résultats, validez sur de nouvelles tâches et approuvez par projet avant toute utilisation réelle. Les règles par mots-clés peuvent ne pas correspondre à la difficulté réelle. Les statistiques ne couvrent que les comparaisons terminées. Le taux de réussite utilise uniquement les entrées que vous avez notées directement. Les moyennes de jetons et de temps utilisent toutes les comparaisons terminées, et les appels interrompus ou échoués sont exclus. Si les deux chemins produisent la même réponse, ce résultat est réutilisé.
