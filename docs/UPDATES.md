# Desktop distribution

`main` carries stable Lumen. `lumen-dev` carries the architecture work and Lumen Lab. Ordinary pushes and merges run CI. Version changes and the old `[build desktop]` marker never publish anything. Keep both branches' workflows synchronized. The default branch registers the manual actions.

## Development installers

Put `[build lab]` in the first line of the pushed head commit on `lumen-dev` to request all four platforms. Alternatively select Actions → Build Lumen Lab → Run workflow and choose all, Apple Silicon, Intel, Windows x64 or Debian amd64. Selecting main in the dispatch UI still resolves the current lumen-dev SHA once. Check the source in the selection log and About. GitHub's dispatch page can show the workflow branch's SHA.

Download the individual installer from the run's **Artifacts** within 30 days. Apple Silicon uses the `_aarch64.dmg` file, Intel uses `_x86_64.dmg`. Replace only Lumen Lab when upgrading. Lab has no in-app updater, release tag, latest.json, production secrets or release write permissions. Ad-hoc macOS app signing permits local execution subject to Gatekeeper and is independent of updater signing.

## Protect the existing credentials before any production release

The distribution repository is [Junroll/lumen-releases](https://github.com/Junroll/lumen-releases/releases). Keep the original signing key, its password and an encrypted offline backup. Never generate a replacement or store credentials in the distribution repository. A workflow condition cannot protect repository-wide secrets from a changed workflow.

1. In the **source** repository open Settings → Environments → New environment → `production`. Under Deployment branches and tags use Selected branches and tags. Add a branch rule for exactly `main`, with no tag rules. Restrict pushes to main and require review of workflow and signing code. Enable a required reviewer and disallow bypass where available. With a second maintainer, prevent self-review.
2. Under Environment secrets, set `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` and `LUMEN_RELEASE_TOKEN` from the original secure copies. The maintainer's signing files are under `~/.config/lumen-release/`. Use a fine-grained token with Contents read/write limited to Junroll/lumen-releases. Leave the original public repository variable `LUMEN_UPDATE_PUBLIC_KEY` unchanged. GitHub does not display secret values. If a value is unavailable, stop and recover it from the secure source.
3. After confirming the protected copies, the owner must retire any repository-wide or inherited grants for the same secrets. Until then, development workflows can still be modified to reference them. Check Settings → Secrets and variables → Actions and any inherited grants. Never delete the original signing files.
4. From a trusted main checkout with authenticated GitHub CLI, run `cd src/frontend && npm run updates:setup`. This read-only audit checks the branch policy, secret names and original public key. It cannot validate secret values. Set **environment variable** `LUMEN_PRODUCTION_READY` to `true` only after checking scope. Keep this flag out of repository variables. Repeat setup and the audit with `npm run updates:setup -- Junroll/NEW-SOURCE-REPO` after moving the source repository. Disable old publication workflows.

## Publish Lumen

1. Review the intended main SHA. Match the version in package.json, package-lock.json, Cargo.toml, pyproject.toml and uv.lock. Add a non-empty version heading and notes to docs/CHANGELOG.md. Choose a newer, unused version.
2. Select Actions → Publish Lumen → Run workflow → main and type the exact numeric version without a v. Other refs, stale SHAs, missing notes, existing destination tags and mismatched versions are rejected. One release runs at a time.
3. Wait for CI and all four native installer checks. Review the SHA and approve the production environment when prompted. The final job rechecks main and the tag, requires the exact six files, signs the two Mac update archives, NSIS and Debian installers and verifies each signature and signed filename/version with Minisign. Only the publication step receives the release token. It creates a new release with both DMGs, four updater payloads, four signatures and latest.json. Inspect failures before retrying. Never overwrite public assets.
4. Check [the feed](https://github.com/Junroll/lumen-releases/releases/latest/download/latest.json) and test upgrades in disposable profiles. Lumen checks on launch, daily and through Settings → About. Review notes, Later, offline handling, confirmation, restart and retained data. Install 3.11.1 manually once to move from the original feed. Keep the Mac app in a writable location. Debian may request authorization.
