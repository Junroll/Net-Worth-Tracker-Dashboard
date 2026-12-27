# Desktop updates

The first updater-enabled version requires a manual install from GitHub Releases. Install the app in a writable location on macOS. Linux uses the Debian installer and may prompt for authorization. Windows uses NSIS. Updates replace application files and leave the local data directory in place.

## One-time setup on the maintainer’s Mac

Use a trusted checkout of the 3.11.0 commit on lumen-dev, Node 24 and an authenticated GitHub CLI account with Actions administration access. Wait for the initial Desktop packages workflow to finish. From the repository root run

```sh
cd src/frontend
npm ci
npm run updates:setup
```

The script creates a password-protected signing key in ~/.config/lumen-release, sets two GitHub Actions secrets and a public repository variable, then reruns the desktop workflow. Keep an encrypted offline backup of that directory. Anyone with the key and password can sign releases. Losing them requires a manual install to trust a replacement key. Never paste them into a chat or commit them.

## Publishing

Major and minor releases build automatically. Include [build desktop] in the subject of a patch that changes src/frontend/package.json to publish it. Add the matching version heading and notes to docs/CHANGELOG.md. Unconfigured builds remain test artifacts only. Keep workflow edits and signing permissions restricted to trusted maintainers.

Verify the release contains both DMGs, both Mac update archives, the Windows and Debian installers, four signatures and latest.json. On each platform test an older signed install against the new release using a disposable ledger. Confirm Later keeps the notification, disconnected checks fail gracefully, installation restarts the app and the ledger, settings and balance are intact.
