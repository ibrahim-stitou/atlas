# Contribuer à Lumen

Merci de votre intérêt ! Corrections, nouveaux langages, traductions, tests sous macOS et Linux :
toute aide est bienvenue.

## Avant de commencer

- **Bug** : ouvrez une [issue](https://github.com/ibrahim-stitou/lumen/issues) avec votre système, la version
  de Lumen (palette de commandes, **Lumen : à propos**), les étapes pour reproduire et, si possible,
  le contenu de la vue **Sortie**.
- **Nouvelle fonctionnalité** : ouvrez d'abord une issue pour en discuter. Le [backlog](docs/BACKLOG.md)
  donne les priorités du moment ; une idée qui y figure déjà a plus de chances d'être acceptée vite.
- **Faille de sécurité** : ne l'ouvrez pas en issue publique, voir [SECURITY.md](SECURITY.md).

## Mettre en place l'environnement

Tout est décrit dans [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) : prérequis (Node ≥ 20, pnpm, Rust stable),
lancement en mode développement, tests unitaires et de bout en bout, organisation du code.
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explique comment les pièces s'assemblent.

```bash
pnpm install
pnpm dev
```

## Proposer une modification

1. Forkez le dépôt et créez une branche depuis `main`.
2. Gardez la pull request centrée sur un sujet : plusieurs petites PR valent mieux qu'une grosse.
3. Vérifiez avant d'envoyer :

   ```bash
   pnpm typecheck
   pnpm test
   cargo test --workspace
   cargo clippy --workspace --all-targets -- -D warnings
   ```

4. Ajoutez des tests pour la logique nouvelle (Vitest côté interface, `cargo test` côté Rust).
5. Décrivez dans la PR ce qui change, pourquoi, et comment vous l'avez testé (captures bienvenues pour l'interface).

## Conventions

- Textes de l'interface en **français**, avec leur traduction anglaise dans `apps/desktop/src/lib/i18n/en.ts`.
- Messages de commit en français, à l'impératif ou au nominal, première ligne courte.
- Pas de dépendance lourde sans discussion préalable : la légèreté fait partie du projet.

## Licence

Lumen est sous licence [GPL-3.0-or-later](LICENSE). En proposant une contribution, vous acceptez
qu'elle soit distribuée sous cette même licence.
