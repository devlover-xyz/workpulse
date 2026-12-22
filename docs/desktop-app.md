# The macOS desktop app

The tracker is a native Swift/SwiftUI menu bar app for **macOS 14 Sonoma or newer**. It runs the
timer, measures activity, detects idle time, takes the (optionally blurred) screenshots, records apps
and website domains, and syncs everything to your WorkPulse server. It keeps working offline and
syncs later.

- [Build and install](#build-and-install)
- [Sign in](#sign-in)
- [macOS permissions](#macos-permissions)
- [Give the app to your team](#give-the-app-to-your-team)
- [Automatic updates for your own builds](#automatic-updates-for-your-own-builds)
- [Uninstall](#uninstall)

## Build and install

You need Xcode 15.3 or newer (Swift 5.10) and [Bun](https://bun.sh).

```bash
git clone https://github.com/amanahcodeworks/workpulse
cd workpulse
bun install

# Once per build Mac: a stable self-signed code-signing identity, "WorkPulse Code Signing".
desktop/scripts/make-codesign-cert.sh

bun run desktop                               # builds desktop/build/WorkPulse.app and opens it
cp -R desktop/build/WorkPulse.app /Applications/
```

Why the certificate: macOS ties the *Screen Recording* and *Automation* permissions to the app's
signature. An ad-hoc signature changes with every build, so people would have to grant Screen
Recording again after each update. To sign with your own Apple Developer ID instead, set
`WP_CODESIGN_IDENTITY="Developer ID Application: …"`. For a quick local test without any certificate:
`WP_ALLOW_ADHOC=1 bun run desktop`.

The app bundles the LiveKit frameworks for meetings, so it is about 50 MB.

## Sign in

Click the WorkPulse icon in the menu bar and enter:

- **Server URL**: your server, for example `https://workpulse.example.com` (the dashboard's
  **Desktop app** page shows it), or `http://localhost:4000` for a local server.
- The **email and password** of your WorkPulse account.

The session is kept in `~/Library/Application Support/WorkPulse` (file mode 600).

Then pick a project and press **Start**. The timer shows in the menu bar and keeps running when the
popover is closed. A card on a board has a **Start tracking** button that opens the app
(`workpulse://` link) and starts the timer on that card.

## macOS permissions

| Permission | Used for | Without it |
|---|---|---|
| Screen Recording | Screenshots (when the organization has them on) and screen sharing in meetings | No screenshots; time and activity are still tracked |
| Automation (your browser) | Reading the domain of the active tab for website tracking | Apps are tracked, websites are not |
| Camera, Microphone | Meetings, only when you turn them on | You can still join and watch |

macOS asks for each one the first time it is needed. You can change them later in **System Settings →
Privacy & Security**.

Keyboard and mouse activity is measured from input events counted once per second. The app never
reads what you type.

## Give the app to your team

The simplest way: zip `WorkPulse.app` (`ditto -c -k --keepParent desktop/build/WorkPulse.app
WorkPulse.zip`) and share the file. Because the app is not notarized by Apple, people open it the
first time with **right-click → Open**.

For a download link on your own server and automatic updates, see the next section.

## Automatic updates for your own builds

Installed apps check an update feed (`latest.json`) when they start and every 6 hours, and offer
**Install & Restart** when there is a newer version. Each update is checked against a SHA-256 hash
and an **Ed25519 signature** made with your private key, and the signature also covers the version
number, so a forged update or a downgrade is refused.

The repository's builds use the project's own feed and public key. To publish updates for **your**
builds, use your own key and your own server:

1. **Create your signing key** (once; back up the private key, without it you cannot ship updates):

   ```bash
   desktop/scripts/keygen.sh
   # private key: ~/.config/workpulse/update_signing_key
   # public key:  written to desktop/update_public_key.txt and built into the app
   ```

2. **Publish a release** to your server's `/downloads` folder:

   ```bash
   export WP_FEED_URL=https://workpulse.example.com/downloads/latest.json
   export WP_DOWNLOAD_BASE=https://workpulse.example.com/downloads
   bun run desktop:release 1.6.0 "What's new in this version"
   ```

   This raises the build number, builds and signs the app, and writes `WorkPulse-1.6.0.zip`,
   `WorkPulse.zip` and `latest.json` to `web/public/downloads/`.

3. **Deploy the server again** so it serves the new files: `bun run deploy`, or rebuild your Docker
   image (`docker build -t workpulse .`), since `web/public` is part of the dashboard build. The
   dashboard's **Desktop app** page then shows a download button, and installed apps offer the
   update.

Always build with the same code-signing certificate, or people have to grant Screen Recording again.

| Build variable | Default | Description |
|---|---|---|
| `WP_FEED_URL` | the project's feed | Update feed built into the app. |
| `WP_PUBLIC_KEY` | `desktop/update_public_key.txt` | Ed25519 public key built into the app. |
| `WP_CODESIGN_IDENTITY` | `WorkPulse Code Signing` | Keychain identity used to sign the app. |
| `WP_ALLOW_ADHOC` | unset | `1` builds with an ad-hoc signature when no identity exists. |
| `WP_SIGNING_KEY` | `~/.config/workpulse/update_signing_key` | Private key used by `release.sh`. |
| `WP_DOWNLOAD_BASE` | the project's server | Base URL of the zip files written into `latest.json`. |

## Uninstall

Quit WorkPulse from its menu, delete `/Applications/WorkPulse.app`, and remove
`~/Library/Application Support/WorkPulse`.
