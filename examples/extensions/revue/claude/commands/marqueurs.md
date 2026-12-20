---
description: Liste les marqueurs TODO, FIXME et NOTE du projet, groupés par fichier
argument-hint: "[dossier]"
---

Cherche les marqueurs `TODO`, `FIXME` et `NOTE` dans le projet (ou seulement dans `$ARGUMENTS` si un
dossier est donné), en ignorant `node_modules`, `target` et `.git`.

Présente-les groupés par fichier, avec le numéro de ligne et le texte du marqueur, les `FIXME` en
premier. Termine par un total par type. Ne modifie aucun fichier.
