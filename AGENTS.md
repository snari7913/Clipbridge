# UI icon convention

Use inline SVG or SVG assets for every UI icon added or modified. Do not use Unicode symbols, emoji, icon fonts, or CSS-drawn shapes as icons. Preserve accessible labels on controls; decorative SVGs must have `aria-hidden="true"` and `focusable="false"`.

# Release version convention

Keep the current mint release at 0.5.2; do not bump or publish solely to record this policy. The next functional update is 0.5.3, followed by 0.5.4, 0.5.5, 0.5.6, etc., as explicitly requested by the user. Keep the UI, package.json/package-lock.json, Cargo.toml/Cargo.lock, Tauri configuration, installer names and updater manifest on the same actual version. Do not introduce display-version aliases, four-part reinterpretations or hidden compatibility version numbers. The already-published 0.5.2 used internal 0.5.20; moving those clients to actual 0.5.3 requires a one-time manual installation. Preserve previously published signed downloads when reusing a historical version number.
