# UI icon convention

Use inline SVG or SVG assets for every UI icon added or modified. Do not use Unicode symbols, emoji, icon fonts, or CSS-drawn shapes as icons. Preserve accessible labels on controls; decorative SVGs must have `aria-hidden="true"` and `focusable="false"`.

# Release version convention

0.5.3 uses the same actual version in UI, package/lock files, Cargo, Tauri, installers and updater manifests. Next releases are 0.5.4, 0.5.5, 0.5.6, etc. Do not introduce display aliases, four-part reinterpretations or hidden compatibility versions. The old public 0.5.2 had internal 0.5.20, so its users need a one-time manual install of actual 0.5.3. Preserve historical signed downloads when reusing a version number.
