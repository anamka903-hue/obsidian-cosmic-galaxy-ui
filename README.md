# Obsidian Cosmic Galaxy UI

Raycast-inspired minimal theme (`#07080a`–`#121212`, `1px #242728` hairlines, `Inter ss03`) paired with a Three.js 3D Cosmic Galaxy knowledge universe, draggable Zen Dock, and Stark Holo HUD.

## Local Preview (No Obsidian Required)

```powershell
cd plugin
npm.cmd install
npm.cmd run build:preview
npx.cmd serve .
```

Then open `http://localhost:3000/preview.html` (or serve the repository root so `../theme/theme.css` resolves cleanly, e.g. `npx.cmd serve .` and open `http://localhost:3000/plugin/preview.html`).

- **Multiverse by Project Folder:** Each vault folder becomes its own tilted 3D barred-spiral galaxy around the **Central Ark (`Ковчег`)** at `(0,0,0)`. The active folder's galaxy burns at `100%` while inactive folders rest at `~22%`.
- **Switch Universes:** Automatically follows your active note in Obsidian, or warp manually by clicking a 3D galaxy, using the **Вселенные** strip in `ZenDock`, or opening **Ковчег**.
- **Hover** any star or Black Hole to inspect its lifecycle stage and link count.
- **Click** a star/Black Hole to fly in and open the translucent note overlay.
- **Stark Holo HUD:** Toggle between `Holo View` (dialogue cards + floating constellation orbs with fast `300ms` tooltips) and `Raw Edit`, or switch the 3D scene into Stark holographic sphere mode.
- **Edit & Save** a Black Hole note (e.g. *Singularity Seed*) to update its `mtime` and reignite it into a radiant star.
- **Drag** the Zen Dock by its handle or collapse it into a compact capsule.

## Vault Installation

1. **Build the plugin:**
   ```powershell
   cd plugin
   npm.cmd run build
   ```
2. **Install the Theme:**
   Copy `theme/manifest.json` and `theme/theme.css` into:
   `<YourVault>/.obsidian/themes/Obsidian Void Galaxy/`
   Enable **Obsidian Void Galaxy** in *Obsidian → Settings → Appearance → Themes*.
3. **Install the Plugin:**
   Copy `plugin/manifest.json`, `plugin/main.js`, and `plugin/styles.css` into:
   `<YourVault>/.obsidian/plugins/obsidian-galaxy-ui/`
   Enable **Obsidian Galaxy UI** in *Obsidian → Settings → Community plugins*.

## Settings

- **Black Hole threshold (days):** Default `30` days (configurable from `7` to `180`).
- **Render quality:** `low`, `medium`, or `high`.
- **Zen Dock position:** Reset back to the default top-right anchor.
- **Antigravity bridge script path:** Path to `bridge/sync-antigravity.mjs` (or set the `OBSIDIAN_GALAXY_BRIDGE` environment variable).
- **Antigravity Bridge:** Run `node bridge/sync-antigravity.mjs` (or use the plugin's `Sync Antigravity Projects & Chats` command / startup auto-sync) to sync Antigravity projects and root chats into your vault with real `mtime` timestamps. Override the target vault directory via `OBSIDIAN_VAULT_DIR` (defaults to `~/Documents/Obsidian Vault`).
