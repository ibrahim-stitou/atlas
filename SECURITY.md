# Sécurité

Lumen pilote Claude Code, exécute des commandes dans vos projets et range des identifiants dans le coffre
du système : les failles de sécurité sont prises au sérieux.

## Signaler une faille

**N'ouvrez pas d'issue publique.** Utilisez le signalement privé de GitHub :
onglet **Security** du dépôt, puis **Report a vulnerability**.

Indiquez la version de Lumen, votre système, les étapes pour reproduire et l'impact possible.
Vous recevrez une première réponse sous une semaine. Une fois le correctif publié, le signalement
peut être rendu public, avec votre nom si vous le souhaitez.

## Versions suivies

Seule la dernière version publiée reçoit des correctifs de sécurité. Les installations existantes
se mettent à jour automatiquement : chaque mise à jour est signée, et Lumen refuse toute archive
qui n'est pas signée par la clé de l'auteur.

## Périmètre

Sont notamment concernés : l'exécution de commandes ou de fichiers sans action de l'utilisateur,
la fuite d'identifiants (clés API, jetons), le contournement de la confiance demandée à l'ouverture
d'un dossier ou des autorisations de Claude, et les mises à jour.

Les failles de Claude Code lui-même sont à signaler à Anthropic.
