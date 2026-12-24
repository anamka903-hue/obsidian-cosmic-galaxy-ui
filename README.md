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
- **Observatory Chat & Note Reader:** Two-column reader (`1040px`) with live search, numbered prompt/section index, `Project Hub` / `Master Ark` navigation, linked-star stage indicators, GFM tables, and syntax code cards with 1-click `Copy` (UI polish informed by `unslop` by Damir Sokolovsky `@heydamir`, CC BY 4.0). Toggle `Raw edit` (`Ctrl+S`) or switch the 3D scene into Stark holographic sphere mode.
- **Interactive Project File Tree (`project-tree`):** Smoothly collapsible live directory tree inside project hubs with inline text/code editing (`Ctrl+S`) and external "Open With…" actions.
- **16-bit HalfFloat Linear-HDR 3D Engine:** Single-pass ACES Filmic tone mapping, 6,500-star all-sky Planck blackbody starfield, Salpeter IMF supergiants, Moffat/Airy stellar optics with spectral JWST/Hubble diffraction spikes, anisotropic spiral-arm dust lanes, and Eddington limb-darkened close-up stars.
- **Edit & Save** a Black Hole note (e.g. *Singularity Seed*) to update its `mtime` and reignite it into a radiant star.
- **3D Galaxy Search & Filters:** Filter and highlight stars directly in 3D by text query, tag, or lifecycle stage while dimming unmatched stars and links.
- **Vault Health & Resurrection (`Ковчег`):** Inspect Black Hole count, orphan notes, and top hubs; click **Воскресить** to reignite a Black Hole note or trigger **Random Forgotten Star** from the Command Palette.
- **1-Click Clean PNG Snapshot:** Export a UI-free PNG capture of the 3D galaxy from the HUD bar.
- **Adaptive Quality & Unit Tests:** `auto` / `low` (no HDR bloom) / `medium` / `high` modes with automatic FPS step-down (`< 28 FPS`), minified `~724 KB` bundle, MIT `LICENSE`, `versions.json`, and 28 zero-dependency `node:test` unit tests (`node --test`).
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
- **Render quality:** `auto`, `low` (no HDR bloom), `medium`, or `high` (with automatic FPS step-down in `auto`).
- **Zen Dock position:** Reset back to the default top-right anchor.
- **Antigravity bridge script path:** Path to `bridge/sync-antigravity.mjs` (or set the `OBSIDIAN_GALAXY_BRIDGE` environment variable).
- **Antigravity Bridge:** Run `node bridge/sync-antigravity.mjs` (or use the plugin's `Sync Antigravity Projects & Chats` command / startup auto-sync) to sync Antigravity projects and root chats into your vault with real `mtime` timestamps. Override the target vault directory via `OBSIDIAN_VAULT_DIR` (defaults to `~/Documents/Obsidian Vault`).
- **Fast Single-Chat & Hook Modes:** Use `--latest` or `--conversation <id>` to update only one chat note quickly. Use `--hook` as an Antigravity `Stop` hook in `hooks.json` (reads camelCase JSON from `stdin`, skips subagents and canceled turns, and prints `{"decision":"allow"}`).
