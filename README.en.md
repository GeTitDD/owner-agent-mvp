# Owner Companion

[简体中文](README.md) · [User guide](docs/usage.md) · [Development](.github/CONTRIBUTING.md) · [Architecture](docs/architecture.md)

A local-first desktop companion for developers working across multiple repositories. Recover context, distill experience, reuse reviewed knowledge, and consolidate memory with an auditable way back.

**Beta · Node.js ≥ 22.13 · Electron · MIT for original code**

<img src="docs/assets/overview.png" width="440" alt="Owner Companion conversation card with structured answers and source references">

## What you can do

- Add a local repository or a GitHub URL. Downloading a project does not install dependencies or run its scripts.
- Opt into read-only Git observation for each project; resume a development thread with source-backed context and explicit unknowns.
- Select bundled skills with `/`, use `@@` to identify an object, and keep the selected skill distinct from your question.
- Review extracted lessons before promoting them to scoped knowledge. Inspect the revision used by an answer and record reuse feedback.
- Run **Dreaming** consolidation in the background, compare proposals with their sources, explicitly activate a memory version, and roll back with an audit trail.

The observer does not modify watched repositories. Separate write actions follow destination-specific confirmation rules. Model requests send your question and selected context to your configured provider; **local storage does not imply offline inference**. Read [security and data boundaries](.github/SECURITY.md).

## Run from source

Install [Node.js 22](https://nodejs.org/) (at least 22.13) and Git, then:

```sh
git clone --depth 1 https://github.com/GeTitDD/owner_Pi.git
cd owner_Pi
npm run setup
npm start
```

A shallow clone avoids downloading historical assets. Omit `--depth 1` when you need the full history. `npm run setup` prepares dependencies and Electron with visible progress. Rerun it after interruption, or explicitly select `npm run setup -- --source=mirror` if GitHub downloads are unavailable; see [installation recovery](docs/usage.md#安装与启动故障).

The Pi SDK and model catalog are bundled; installing a separate Pi CLI is optional. For example, set `DEEPSEEK_API_KEY` before starting: `export DEEPSEEK_API_KEY='your-provider-key'` on macOS/Linux, or `$env:DEEPSEEK_API_KEY='your-provider-key'` in PowerShell. Run `npm start`, choose a `deepseek/…` model via the welcome screen or gear menu, click “测试连接” to send a fixed short request, then save and send a question. The test may incur a small provider charge; it sends no project, chat history or memory and does not save your selection. Never put credentials in the repository. See [provider configuration](docs/usage.md#模型配置) for other or custom providers.

Model features require a reachable provider; local browsing and rollback remain available without one. See [data locations](docs/usage.md#数据位置与隔离试用).

The source desktop app is used on macOS and Windows. Windows packaging is configured; **a macOS check is not a Windows acceptance result**. No prebuilt download or cross-platform certification is promised by this README.

## Project map

| Path | Purpose |
| --- | --- |
| `desktop/`, `web/` | Electron shell, pet window and optional workbench |
| `src/`, `domains/` | Application rules, scoped storage, observation, skills and memory |
| `resources/skills/` | Pinned pstack and Matt Pocock skill packages with original licenses |
| `bin/`, `adapters/` | CLI tools and Pi adapters |
| `integrations/`, `plugins/` | Optional OpenClaw and Cindy integrations |
| `tests/`, `scripts/` | Unit tests, local acceptance and build tooling |
| `docs/` | Current guides, architecture decisions and release notes |

## Development

```sh
npm test
npm run check
npm run check:repo
```

UI changes also require operating the real app and inspecting screenshots. Evidence, local databases, credentials, build output and private artwork stay outside the tracked tree. Checks run locally; GitHub CI is not required. See [CONTRIBUTING.md](.github/CONTRIBUTING.md), [development guide](.github/CONTRIBUTING.md) and [code of conduct](.github/CODE_OF_CONDUCT.md).

## Latest changes

### 2026-12-01

- A selected skill can be sent with an empty input using Send or Enter; additional instructions are optional.

- Explicit skills retain their method and output structure; follow-ups preserve host records of selection and supplied instructions. Missing tools are explained without claiming full execution or requiring internal command syntax.

- Added `npm run setup` with environment checks, visible runtime download progress, retries and an explicit mirror option. The welcome screen links to model setup, with an explicit fixed-request connection test and cancellation.

- Quick start uses a shallow clone, documents provider setup and Electron download recovery, and patches a known Windows command-injection issue in a runtime dependency.

- Current documentation is consolidated into usage and architecture guides; historical designs are archived locally.
- The GitHub project page opens in Chinese by default, with an English version linked at the top.
- Original code and documentation use MIT; third-party license scope is documented.
- Public builds do not include mascot artwork. Import your own local static images or animated packs; a fresh profile opens the main panel without an empty pet window.
- The public tree keeps current documentation and necessary source; historical evidence and private assets are archived locally.
- Removed an unused root dependency and stale commands; added repository hygiene checks.

[Full release notes](CHANGELOG.md) · [Architecture](docs/architecture.md)

## License

Original code and documentation: [MIT](LICENSE), Copyright © 2026 GeTitDD. Bundled skills retain their MIT notices. Cindy-derived design references retain Apache-2.0 notices; the Wikipe-tan icon and its derivatives use CC BY-SA 3.0. See [third-party notices](resources/licenses/THIRD_PARTY_NOTICES.md). Imported user resources require their own rights; they are not licensed by this repository's MIT license.
