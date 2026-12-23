# Signature du code Windows

Sans signature, Windows SmartScreen affiche « Windows a protégé votre ordinateur » au premier lancement
de l'installeur. La signature demande un certificat de signature de code : il ne peut pas être créé par
le dépôt, il faut l'obtenir auprès d'un fournisseur, au nom d'une personne ou d'une organisation vérifiée.

Le workflow `release.yml` est prêt : dès que la configuration ci-dessous existe, l'exécutable et les
installeurs (NSIS et MSI) sont signés pendant la construction, avant le calcul des signatures de mise à jour.
Sans configuration, rien ne change (installeurs non signés).

## Option 1 : Azure Artifact Signing (déjà branchée dans le workflow)

Service de Microsoft (ex-Trusted Signing), environ 10 $ par mois (offre Basic). Les certificats sont
gérés par Microsoft, sans clé à garder, et la réputation SmartScreen s'acquiert vite.

Conditions : la validation d'identité « Public Trust » est ouverte aux organisations de certains pays et,
pour les développeurs individuels, seulement aux États-Unis et au Canada (à vérifier au moment de la
demande : https://learn.microsoft.com/azure/artifact-signing/quickstart).

1. Créer un compte Artifact Signing dans Azure, faire valider l'identité, créer un profil de certificat
   « Public Trust ».
2. Créer une inscription d'application (Microsoft Entra ID) avec un secret client, et lui donner le rôle
   « Artifact Signing Certificate Profile Signer » sur le compte.
3. Dans le dépôt GitHub `atlas`, Settings → Secrets and variables → Actions :
   - secrets : `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET` ;
   - variables : `ARTIFACT_SIGNING_ENDPOINT` (ex. `https://weu.codesigning.azure.net`),
     `ARTIFACT_SIGNING_ACCOUNT` (nom du compte), `ARTIFACT_SIGNING_PROFILE` (nom du profil).
4. Publier une version : l'étape « Signature du code Windows » installe `trusted-signing-cli` et Tauri
   signe chaque fichier avec `trusted-signing-cli -e … -a … -c … -d Atlas %1`.

## Option 2 : SignPath Foundation (gratuit pour les projets open source)

Atlas est public sous GPL-3.0 : il peut demander un certificat gratuit sur https://signpath.org.
Le certificat est au nom de « SignPath Foundation » (éditeur affiché), l'authentification à deux facteurs
est obligatoire sur GitHub et SignPath, et le projet doit publier une politique de signature avec la
mention « Free code signing provided by SignPath.io, certificate by SignPath Foundation ».
La signature passe par l'action GitHub de SignPath (envoi des fichiers construits, puis récupération des
fichiers signés) : le workflow sera adapté une fois le projet accepté.

## Option 3 : certificat commercial (OV)

Un certificat « Organization/Individual Validation » d'une autorité (Certum, Sectigo, SSL.com…), stocké
dans un HSM en ligne, puisque les clés ne peuvent plus être livrées en fichier. Le workflow se branche de la
même façon avec la commande de signature du fournisseur. La réputation SmartScreen d'un nouveau
certificat OV se construit au fil des téléchargements : l'alerte peut persister quelques semaines.
