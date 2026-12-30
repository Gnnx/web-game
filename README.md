# DEAD ZONE — browser zombie survival shooter

A zombie survival shooter you can play in **first-person 3D** or **top-down twin-stick**,
switching with `V`. It runs from a single static page: no build step, no bundler, no install,
no login. Serve the folder, open the page, shoot.

![genre](https://img.shields.io/badge/genre-survival%20shooter-ff3b30)
![deps](https://img.shields.io/badge/dependencies-vendored%20three.js%20only-46e07a)
![rendering](https://img.shields.io/badge/rendering-webgl%20%C2%B7%20canvas%202d-b9f24c)

## Download the deploy zip

Release **[v0.2.1](../../releases/tag/v0.2.1)** is the current build (first-person 3D, three.js
vendored so the page still fetches nothing external), committed in the tree and tagged so the link
never goes stale:

```
https://github.com/Gnnx/web-game/raw/v0.2.1/dead-zone-netlify-upload.zip   # drag into Netlify Drop
https://github.com/Gnnx/web-game/raw/v0.2.1/dead-zone-source.zip           # full source + tests + server.js
```

`v0.2.0` was the first 3D release and `v0.1.0` the top-down-only build; both stay tagged, but
**v0.2.1 fixes inverted horizontal mouse look, non-view-relative WASD and the frame-rate problems**,
so use it unless you specifically want the older behaviour.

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
| Dash (i-frames) | `Space` / `Shift` | double-tap right side |
| Reload | `R` | — |
| Swap weapon | `Q` / `E` | — |
| Pause | `Esc` / `P` | ❚❚ button |
| Mute | `M` | 🔊 button |
| **Switch view (3D ⇄ top-down)** | `V` | 🎥 button |

**In 3D**, `W A S D` moves relative to where you are looking (`W` walks into the screen at any
yaw, `A`/`D` strafe), the mouse turns the camera, and your crosshair *is* your aim: head shots are
aimable and cover height matters.

The game asks to capture the pointer as soon as a run is playable — the click that starts it, then
any click or keypress — but **capture is never required**: if the browser refuses it (or you press
`Esc`), hold the left button and drag to look instead, and the fire button keeps working. Losing
the capture no longer pauses the run. `Esc` / `P` pauses explicitly. The on-screen hint tells you
when the pointer is free. If WebGL is unavailable the game stays top-down, so the 3D path can
never be the reason the page does not work.

On touch devices the game shows virtual sticks automatically (`body.touch`) and uses
drag-to-look instead of pointer lock. Your last choice is remembered in `localStorage`
(`dz-view`).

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
  main.js       boot, fixed-timestep loop, view switching, run/pause/level-up/game-over states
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
  render.js     all procedural canvas drawing for the top-down view (terrain, entities, effects)
  hud.js        canvas HUD: vitals, ammo, dash, minimap, hostiles
  input.js      keyboard/mouse/touch intents, pointer lock, drag-look, surface rebinding
  models3d.js   the shared model layout: proportions for the meshes AND the hitbox volumes
  combat3d.js   hitscan maths for 3D (ray vs box volumes, cover height, aim assist, zones)
  shoot3d.js    turns a hitscan result into damage, blood, tracers and floating numbers
  scene3d.js    builds the three.js arena / zombie / pickup meshes (contains no WebGL calls)
  render3d.js   the only module that needs WebGL: renderer, pools, camera, per-frame draw
  vendor/       three.js r169 (MIT) plus its license, committed so nothing is fetched remotely
  ui.js         DOM overlays and banners
  audio.js      synthesized WebAudio SFX + adaptive bassline (no audio files)
test/           headless harnesses (see below)
```

Everything — art, sound, level geometry — is generated at runtime. There are **no asset
files**, so first paint is instant and the whole game is a few dozen kilobytes of source.

## Design notes

* **The simulation stays 2D.** Zombies, bullets, AI and the arena live on the same `(x, y)`
  plane; the 3D view maps sim units to metres (`VIEW3D.S = 0.05`) and uses height as a third
  axis only for rendering and hitscan. One set of rules, one wave director and one balance pass
  therefore serve both views instead of maintaining two games.
* **Silhouette equals hitbox.** `models3d.js` is the only description of a zombie's proportions:
  `scene3d.js` builds boxes from it and `combat3d.js` derives the hit volumes from the same
  layout, so what you can hit can never drift from what you can see (asserted in
  `test/scene3d.mjs` for every posed corner of every model part).
* **Waves arrive from a direction.** In 3D each wave picks 1-3 perimeter *breaches* and spawns
  there instead of in a ring around the player, so hordes are visible approaching from a side and
  the wave kind (horde, pack hunt, siege, attrition) reads as a different shape of pressure.
* **One boot, one renderer.** `main.js` auto-boots on import, so `boot()` is idempotent and
  `enable3D()` shares an in-flight promise: two callers used to build two WebGL contexts and two
  simulation loops, which is exactly the kind of leak that only shows up as a hot laptop.
* **Lights are a per-pixel cost, so they are pooled.** A forward renderer shades *every* light for
  *every* fragment of every lit material — range, intensity and on-screen position are irrelevant
  to that bill. Six lamp posts once meant six point lights over the whole arena and first-person
  crawled on integrated GPUs; now the lamps share a pool of at most three lights that `render3d.js`
  parks on the nearest ones each frame. The pool size never changes at runtime, because adding or
  removing a light recompiles every lit shader.
* **Quality is measured, not guessed.** Nothing can know a player's GPU from here, so
  `render3d.js` watches the frame times it is handed and walks a small ladder — drawing-buffer
  scale first, lights second — then gives quality back when frames are cheap. It waits out the
  first 45 frames so shader-compile hitching is not mistaken for a slow device, and cools down in
  both directions so it cannot oscillate. `node test/perf.mjs` asserts both directions.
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
npm test                    # imports, markup, self-containment, 3D maths, simulation
node test/smoke.mjs 42      # one deterministic seed of the full game
node test/raycast.mjs 7     # hitscan / hitbox suite on its own
```

The suite runs in this order:

| file | what it proves |
| --- | --- |
| `imports.mjs` | every named import resolves and the module graph stays acyclic |
| `html.mjs` | ids/classes the code reaches for actually exist in `index.html` |
| `bundle.mjs` | no remote URLs, no bare specifiers, every path relative (so any static host works) |
| `raycast.mjs` | 5000 seeded shots: hitboxes contain their silhouettes, cover occludes by height, zones credit correctly |
| `scene3d.mjs` | arena/zombie mesh construction and that the WebGL-free scene module never imports the renderer |
| `input.mjs` | pointer lock rules, drag-look, and that input follows the *visible* canvas |
| `render3d.mjs` | loads the real three.js with only `WebGLRenderer` faked, then runs 600 frames of the live scene graph and fails on non-finite transforms, hide-only pools or leaked meshes |
| `threemode.mjs` | 200 s of real first-person play with no GPU: mouse-look → hitscan → damage → waves, plus the anti-stall guarantee |
| `feel.mjs` | drives the **real animation-frame loop** to check the controls: a rightward mouse move must rotate the camera toward `forward × up` (the mirror-image signature of an inverted yaw), `W` must walk along the view direction at every yaw, look/fire must work with no pointer lock, and losing the lock must not pause |
| `perf.mjs` | per-frame CPU budget plus the GPU-facing bill: lights in the render state, `needsUpdate` writes, allocations, and that the adaptive-quality ladder reacts to late frames |
| `smoke.mjs` | the whole game across menu, run, level-ups, death, restart, all six zombie types and touch |

`test/smoke.mjs` stubs `document`/`window`/Canvas2D and boots the **real** modules, then plays
thousands of fixed-timestep frames with a bot (hold-fire, auto-aim, random strafing, dashing)
across the menu scene, a 260 s run, level-up picks, weapon swaps, pause, death, persistence,
all six zombie types, chain-detonating barrels and the touch stick paths. The canvas stub
flags negative radii, non-finite coordinates and out-of-range alpha the way a real
`CanvasRenderingContext2D` does, so drawing bugs surface here instead of in the browser.

There is no headless WebGL here. `test/render3d.mjs` closes most of that gap by loading the real
vendored three.js and replacing only `THREE.WebGLRenderer`, so the scene graph, instanced buffers,
pooling and disposal all execute for real; what it cannot check is how the frame actually looks.
Everything else — model layout, hitscan, zone credit, cover, view switching, wave pressure — runs
on the real modules either way, and `test/threemode.mjs` plays a full first-person run with the
renderer absent, which is the same code path a browser with no WebGL takes.
