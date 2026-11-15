# UI icon convention

Use inline SVG or SVG assets for every UI icon added or modified. Do not use Unicode symbols, emoji, icon fonts, or CSS-drawn shapes as icons. Preserve accessible labels on controls; decorative SVGs must have `aria-hidden="true"` and `focusable="false"`.

# Release version convention

Use actual 0.5.3, then 0.5.4, 0.5.5, etc., consistently in the app, package/lock files, Cargo, Tauri, installers and the modern `/updates/current.json` feed. The user explicitly requires existing installations to upgrade automatically. Keep `/updates/latest.json` as the one-time legacy bridge at protocol version 0.5.21-bridge.1, signed with the ORIGINAL key for that protocol version, installing actual 0.5.3 configured to use current.json. Never point modern clients back to the legacy feed or replace the bridge with a lower normal version: that breaks legacy upgrades or causes update loops. The bridge number is not an app/display alias. Do not rotate the updater key. Preserve historical signed downloads.

# Windows main download

The Windows homepage download is a ZIP containing the production MSI. MSI builds retain the normal app identity and original signing key, with their own `/updates/msi/current.json` feed so automatic updates stay MSI-based. Existing EXE installations retain `/updates/current.json`; preserve both feeds and the legacy bridge. macOS packaging and download links are unchanged. Run `scripts/prepare-msi-download.py` only on signed, verified production MSI artifacts; preview identities must never become the main download.
