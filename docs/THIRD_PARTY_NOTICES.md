# Third-party notices

The repository's [MIT license](../LICENSE) covers original code and documentation. It does not replace the licenses of third-party skills, assets, derivatives or dependencies. Preserve these notices when distributing the app.

## Cindy

- Source: <https://github.com/makecindy/cindy>
- Copyright 2025 XD Inc. and Cindy contributors.
- License: Apache License 2.0; [complete bundled text](../resources/licenses/Cindy-APACHE-2.0.txt).
- Cindy mascot templates are not distributed. Previously included artwork has been moved out of the public tree.
- Session-phase naming, selected colors/radii and activity/composer layout references derive from Cindy; their attribution and license are retained even though the mascot templates have been removed. See the corresponding source files under `desktop/` and `src/mascots.mjs`.
- Cindy's React rendering, native island, audio and remote-session runtime are not bundled as part of the desktop shell.

## Bundled skills

Pinned upstream skill packages and their supporting resources are distributed under `resources/skills/`. Their manifests record source revisions and file digests; original bytes and upstream MIT copyright notices are preserved:

- [pstack source and license](../resources/skills/pstack/)
- [Matt Pocock source and license](../resources/skills/matt/)
- [Skill distribution manifest](../resources/skills/manifest.json)

These are method instructions, not permission to expand the application's tool surface. Upstream examples or linked material may have additional terms; do not assume external linked content is relicensed here.

## Wikipe-tan icon

- Original: Kasuga; SVG adaptation: Actam.
- Source: <https://commons.wikimedia.org/wiki/File:Wikipe-tan_face.svg>
- License: CC BY-SA 3.0. [Full text](../desktop/assets/branding/LICENSE-CC-BY-SA-3.0.txt), [source and modification record](../desktop/assets/branding/source.json).
- Modifications: dark/light-blue rounded framing, adjusted composition, PNG/ICO/ICNS exports. Derivative images retain CC BY-SA 3.0 and are not MIT-licensed.

## User mascot packages

The Codex Pet `pet.json` + spritesheet convention is supported by original parser and playback code. No Codex Pet runtime is included. Previously downloaded Petdex packages without established redistribution licenses are excluded from the public tree and builds. A personal import does not grant copyright or redistribution rights, and is not covered by this repository's MIT license.

## Dependencies

npm dependencies retain their own package licenses and notices. Lockfile license fields are metadata, not substitutes for full upstream terms. Distributions must retain the included dependency license files and generated license notices. Do not strip Electron or native-component notices when repackaging.
