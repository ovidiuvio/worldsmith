# Soundtrack licence

The tracks in this folder are © 2026 Ovidiu Ionescu and licensed under the
[Creative Commons Attribution 4.0 International License](https://creativecommons.org/licenses/by/4.0/) (CC BY 4.0).
They were made with an AI music service. This licence covers the music only; the code is under the
[MIT license](../../LICENSE).

You may share and adapt the tracks, also commercially, if you give credit, for example:

> "Weightless Horizon" by Ovidiu Ionescu, from Worldsmith, CC BY 4.0

| track | length |
|---|---|
| Amber Canopy | 1:40 |
| Amber Canyon | 2:15 |
| Beneath the Orange Cloud | 2:41 |
| Cosmic Nebula | 2:12 |
| Crossing the Ring Plane | 6:00 |
| Golden Sepia | 2:16 |
| Orbiting the Silent Green | 1:03 |
| Pale Mist | 2:35 |
| Signals from the Night Side | 1:28 |
| The Azure Hemisphere | 1:33 |
| Weight Of The Near Star | 2:37 |
| Weightless Horizon | 2:55 |

`pack/` holds the same files as script chunks, because a page opened from disk cannot read audio files but can load
scripts. After changing a track, rebuild it from the project root:

```bash
node tools/pack-music.mjs --from music/soundtrack --out music/soundtrack
```
