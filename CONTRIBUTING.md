# Contributing

## Ground rules

* No dependencies, no build step for development: plain `<script>` files sharing `window.WS`, running from `file://`.
* Everything is procedural. Do not add textures, models, fonts or recordings.
* A world is a pure function of its type, seed and overrides: no `Math.random()` or `Date.now()` in generation code.
* Anything you did not write needs its licence checked and a line in [CREDITS.md](CREDITS.md).
* A change to how a world looks is judged by the picture: attach before and after renders of the same seeds.

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) describes the modules and their contracts.

## Run and test

Open `index.html` in Chrome or another Chromium browser. Tests need Node 22 or later and nothing else:

```bash
npm test
```

Checks that drive a real browser need Google Chrome (set `CHROME_BIN` if it is not found), and some need `ffmpeg`.
They live in `test/browser/`:

```bash
node test/browser/system-check.mjs
```

Screenshots from the shell:

```bash
node tools/shoot.mjs --url "index.html?shot=1&ui=0&type=terran&seed=3" --out shot.png --width 1280 --height 800
```

## Publishing

`.github/workflows/test.yml` runs the tests on every pull request and push to `main`. A push to `main` that passes
is then published to GitHub Pages, at <https://ovidiuvio.github.io/worldsmith/>: `npm run build:site` makes
`dist/site`, the single-file build as `index.html` with the soundtrack beside it.

Cloudflare Pages is connected to the repository too and publishes the same folder at
<https://worldsmith-an1.pages.dev/> on every push to `main`. It does not wait for the tests.

## Adding a look or a type

Looks are named starting points of a type: append to `src/gen/looks-solid.js` or `src/gen/looks-gas.js`, or for a
habitable world to `src/gen/looks-living.js` or one of the themed files beside it. A derived
type is listed in `src/gen/types.js` with a `base`, with its recipe in `derived-solid.js`, `derived-mosaic.js` or
`derived-gas.js` ([docs/FEATURES.md](docs/FEATURES.md#looks-and-derived-types)). Then check them:

```bash
node --test test/types.test.mjs
```

```bash
node tools/contact.mjs --looks barren,gas-giant --seed 7 --q ultra --out qa
```
