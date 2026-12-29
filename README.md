# DEAD ZONE — browser zombie survival shooter

A top-down, twin-stick zombie survival game that runs from a single static page.
No build step, no bundler, no dependencies, no login: serve the folder, open the page, shoot.

![genre](https://img.shields.io/badge/genre-survival%20shooter-ff3b30)
![deps](https://img.shields.io/badge/dependencies-0-46e07a)
![canvas](https://img.shields.io/badge/rendering-canvas%202d-4fd1ff)

## Download the deploy zip

Release **[v0.1.0](../../releases/tag/v0.1.0)** ships the built bundle, committed in the tree
and tagged so the link never goes stale:

```
https://github.com/Gnnx/web-game/raw/v0.1.0/dead-zone-netlify-upload.zip   # 48 KB, drag into Netlify Drop
https://github.com/Gnnx/web-game/raw/v0.1.0/dead-zone-source.zip          # full source + tests + server.js
```

Drag that zip onto <https://app.netlify.com/drop> **without unzipping it** — `index.html` sits
at the archive root, so the game is served at `https://<site>.netlify.app/` instead of
`/<folder>/index.html` (the usual "static game won't open on Netlify" mistake).
`dead-zone-source.zip` is a full source snapshot (tests + local server included).

## Publish it as a website

The whole game is 21 static files (~188 KB) that make **zero external requests**, so any host
that serves files works — no server runtime, no Node needed in production.

| Host | How |
| --- | --- |
| **Netlify (drag & drop)** | `npm run build`, then drag the **contents** of `dist/` (or `dead-zone-netlify.zip`) onto app.netlify.com/drop. No build command, no settings. ⚠️ Zip the *contents*, not the `dist` folder — Netlify serves the site root, so `index.html` must land at `/`, not `/dist/` |
| **Netlify (git connected)** | `netlify.toml` in this repo already sets `command = "npm run build"` and `publish = "dist"` |
| **GitHub Pages** | Merge the branch → Settings ▸ Pages ▸ Source: **GitHub Actions** → `.github/workflows/pages.yml` tests + publishes to `https://<user>.github.io/web-game/` |
| **Cloudflare Pages / Vercel** | Framework preset *None*; build command `npm run build`; output directory `dist` |
| **itch.io** | Zip the contents of `dist/` → "Upload new file" → *This file will be played in the browser* |
| **Any web server** | Copy `dist/` to `/var/www/html`, or `npx serve dist` |

Verified locally by serving the staged bundle both at a domain root and under a `/web-game/`
subpath, then crawling `index.html` → every module import the way a browser does: **21/21
files return 200, JavaScript MIME types correct, zero outbound requests.**

`npm run build` stages exactly what ships:

```
dist/
├── index.html     ← site root, which is what Netlify serves for /
├── styles.css
├── .nojekyll
└── js/            19 ES modules
```

`dead-zone-netlify.zip` (≈48 KB, git-ignored) is that folder already zipped with `index.html`
at the archive root, ready for a drag-and-drop deploy: `npm run build && (cd dist && zip -r -X
../dead-zone-netlify.zip .)`

`node test/bundle.mjs dist` (part of `npm test`) proves the folder is self-contained: it walks
`index.html`, resolves every module import recursively, and fails on a missing file, a bare
specifier, an outbound `http(s)` reference, or a **root-absolute path** — the mistake that
silently breaks project sites hosted under a subpath like `/web-game/`.

Nothing needs a Node runtime in production: `server.js` is only a convenience for local play.

## Play it locally

```bash
node server.js          # http://localhost:8000   (zero-dependency static server included)
# or
python3 -m http.server 8000
```

Then open `http://localhost:8000`. Any static host works (GitHub Pages, Netlify, nginx):
upload the folder, that is the whole deployment. ES modules need an `http(s)` origin —
opening `index.html` via `file://` shows a page that tells you to run a server instead of a
blank screen.

## Controls

| Action | Keyboard / mouse | Touch |
| --- | --- | --- |
| Move | `W A S D` / arrows | left thumb stick |
| Aim | mouse | right thumb stick (auto-aims when released) |
| Shoot | hold left click | hold right stick |
| Dash (i-frames) | `Space` / `Shift` | — |
| Reload | `R` | — |
| Swap weapon | `Q` / `E` | — |
| Pause | `Esc` / `P` | ❚❚ button |
| Mute | `M` | 🔊 button |

On touch devices the game shows virtual sticks automatically (`body.touch`).

## The loop

* **Waves** are built from a points budget: the mix escalates from walkers to runners,
  spitters, boomers and brutes. Every **5th wave** spawns an aberration boss that charges.
* **Kills give XP.** Each level pauses the run and offers **3 upgrade cards** from a pool of
  20 (damage, fire rate, pierce, multishot, crit, incendiary, dragon's breath, lifesteal,
  nova core, chem trail, dash, scavenger, bandolier, …) with rarities and level caps.
* **Gear:** M9 sidearm (infinite reserve) plus SMG, breach shotgun, DMR and grenade launcher,
  found in weapon crates and fed by ammo drops. Destructible barrels chain-detonate.
* **Score** is per-kill with a streak multiplier, plus a wave-clear bonus. Best run is stored
  in `localStorage`.

### Zombie behaviour

Walkers shamble, runners sprint, spitters keep their distance and spit acid, boomers detonate
on death, brutes are hard to move and the boss lunges. All of them steer with a spatial-hash
separation pass so the horde flows like a crowd instead of a blob, and they take cover-aware
push-out from every wall, crate and wrecked car.

Two systems keep a run from ever stalling: if a wave slows down the survivors **converge**
(faster, lunging, flagged with off-screen arrows), and a hard time cap retires any zombie that
is genuinely stuck in geometry.

## Code layout

```
index.html      shell + DOM overlays (menu, cards, pause, game over)
styles.css      arcade UI skin
server.js       optional zero-dependency static server
js/
  main.js       boot, fixed-timestep loop, run/pause/level-up/game-over state machine
  const.js      tuning tables (weapons, zombie types, wave mixes, palette)
  utils.js      math, RNG, weighted pick, collision helpers, spatial grid
  state.js      the single mutable G object shared by every system (no imports → acyclic graph)
  world.js      arena generation, cover geometry, collision queries
  camera.js     follow camera, screenshake, screen<->world bridge
  player.js     movement, dash, aim, weapon handling, firing, passives
  zombies.js    spawning, flocking AI, attacks, acid projectiles, straggler recycling
  bullets.js    swept bullet collision, pierce, splash
  harm.js       one place where damage is applied: hits, deaths, explosions, XP, score
  fx.js         particles, blood decals, corpses, floating damage numbers
  pickups.js    medkits / ammo / weapon crates, magnetised drops
  waves.js      budget-based wave director and intermissions
  upgrades.js   upgrade definitions, rarities, card rolls
  render.js     all procedural canvas drawing (terrain, entities, effects)
  hud.js        canvas HUD: vitals, ammo, dash, minimap, hostiles
  ui.js         DOM overlays and banners
  audio.js      synthesized WebAudio SFX + adaptive bassline (no audio files)
test/           headless harnesses (see below)
```

Everything — art, sound, level geometry — is generated at runtime. There are **no asset
files**, so first paint is instant and the whole game is a few dozen kilobytes of source.

## Design notes

* **Fixed 1/60 timestep** with an accumulator (max 5 catch-up steps), so physics behave the
  same at 30 or 144 Hz. Rendering is separate from simulation.
* **Module graph is acyclic on purpose.** `state.js`/`const.js`/`utils.js` import nothing;
  `harm.js` sits at the bottom and mutates `G.player` instead of importing `player.js`, which
  is what makes `node test/imports.mjs` able to prove every named import resolves.
* **Budgeted audio.** Every one-shot goes through a 14-voice/100 ms gate, so 100 zombies
  growling at once cannot stall the audio thread.
* **Entity caps** (130 zombies, 700 particles, 190 decals, 90 damage numbers) bound the worst
  frame; arrays are pooled with swap-pop removal.

## Tests

Headless harnesses — no browser needed:

```bash
npm test                 # imports + markup + full game simulation
node test/smoke.mjs 42   # simulation with a deterministic RNG seed
```

`test/smoke.mjs` stubs `document`/`window`/Canvas2D and boots the **real** modules, then plays
thousands of fixed-timestep frames with a bot (hold-fire, auto-aim, random strafing, dashing)
across the menu scene, a 260 s run, level-up picks, weapon swaps, pause, death, persistence,
all six zombie types, chain-detonating barrels and the touch stick paths. The canvas stub
flags negative radii, non-finite coordinates and out-of-range alpha the way a real
`CanvasRenderingContext2D` does, so drawing bugs surface here instead of in the browser.
