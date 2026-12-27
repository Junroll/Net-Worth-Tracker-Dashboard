# Desktop updates

The first updater-enabled version requires a manual install from GitHub Releases. Install the app in a writable location on macOS. Linux uses the Debian installer and may prompt for authorization. Windows uses NSIS. Updates replace application files and leave the local data directory in place.

## One-time setup on the maintainer’s Mac

Use a trusted checkout on lumen-dev, Node 24 and an authenticated GitHub CLI account with Actions administration access. Wait for the initial Desktop packages workflow to finish. From the repository root run

```sh
cd src/frontend
npm ci
npm run updates:setup
```

The script creates a password-protected signing key in ~/.config/lumen-release, sets two GitHub Actions secrets and a public repository variable, then reruns the desktop workflow. Keep an encrypted offline backup of that directory. Anyone with the key and password can sign releases. Losing them requires a manual install to trust a replacement key. Never paste them into a chat or commit them.

## Moving the source repository

Releases and latest.json live at https://github.com/Junroll/lumen-releases/releases. Keep this destination and the application identifier stable. Install 3.11.1 manually to move from the original feed.

In the trusted source repository, add LUMEN_RELEASE_TOKEN as an Actions secret. Use a fine-grained token with Contents read and write for Junroll/lumen-releases only. Renew before expiry. Never store signing credentials in the distribution repository.

On migration, restore the original signing directory first. From src/frontend run `npm run updates:setup -- Junroll/NEW-SOURCE-REPO` with the actual trusted repository name. This mode copies the original Tauri signing credentials and public key without starting a build. Keep the lumen-dev branch or adjust the workflow branch filters. Publish a higher version from the new source and retire the old publishing workflow.

## Publishing

Major and minor releases build automatically. Include [build desktop] in the subject of a patch that changes src/frontend/package.json to publish it. Add the matching version heading and notes to docs/CHANGELOG.md. Unconfigured builds remain test artifacts only. Keep workflow edits and signing permissions restricted to trusted maintainers.

Verify the release contains both DMGs, both Mac update archives, the Windows and Debian installers, four signatures and latest.json. On each platform test an older signed install against the new release using a disposable ledger. Confirm Later keeps the notification, disconnected checks fail gracefully, installation restarts the app and the ledger, settings and balance are intact.
