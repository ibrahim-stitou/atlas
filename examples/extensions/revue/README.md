# Revue : exemple d'extension qui apporte un plugin Claude Code et des actions Claude

Extension sans code exécuté par Atlas : le dossier [`claude/`](claude) est un plugin
[Claude Code](https://code.claude.com/docs/en/plugins), déclaré par `contributes.claude.plugin`. Une
fois l'extension installée et son droit `claude` accordé, chaque nouvelle conversation du panneau
Claude le charge (`--plugin-dir`) ; désactiver l'extension, dans le projet ou partout, l'en retire à la
conversation suivante.

Le plugin ajoute :
- la commande `/revue:marqueurs [dossier]` : liste les TODO, FIXME et NOTE du projet ;
- l'agent `relecteur-marqueurs` : relit les changements en cours et signale les marqueurs vagues ;
- la compétence `conventions-marqueurs` : les conventions des marqueurs, que Claude suit quand il en écrit.

L'extension ajoute aussi deux actions Claude au-dessus du code (`contributes.claudeActions`) :
- « Revue » sur toutes les fonctions, méthodes et classes ;
- « Écrire les tests » remplacée, en TypeScript et JavaScript, dans les projets qui ont un
  `vitest.config.*` à la racine, par une demande de tests Vitest.

Leur message est préparé dans le champ de saisie du panneau Claude : on le relit avant de l'envoyer.

Un plugin peut aussi apporter des serveurs MCP (`.mcp.json`) et des hooks (`hooks/hooks.json`) : ils
s'exécutent sur la machine, hors du bac à sable des extensions, et Atlas le dit avant d'accorder le
droit. Le bouton ✦ de l'extension, dans la vue Extensions, montre le contenu du plugin.

```sh
claude plugin validate claude
zip -r revue.atlasx atlas-extension.json claude
```
