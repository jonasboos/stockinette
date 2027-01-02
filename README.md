<h1 align="center">stockinette</h1>

<p align="center"><b>Knit any image in the browser. Then pull the loose end.</b></p>

<p align="center"><a href="https://jonasboos.github.io/stockinette/"><img src="media/unravel.webp" width="900" alt="A knitted ginger cat. A cursor grabs the loose yarn in the corner and pulls, the rows come undone one by one and pile up as curly yarn, and the words 'Oh no. The cat.' appear underneath. Then it knits itself back together."></a></p>

<p align="center"><a href="https://jonasboos.github.io/stockinette/"><b>Pull it yourself</b></a> · mouse, touch and keyboard · nothing is uploaded</p>

Every stitch is drawn, and every stitch comes off in the order a real one would: last row first, back and forth. The yarn keeps the colours of the stitches it came from, falls in a heap, and gets knitted back in when you let go.

## Use it

One file, no dependencies, no build step, 24 KB gzipped.

```html
<script type="module" src="https://cdn.jsdelivr.net/gh/jonasboos/stockinette@1/stockinette.js"></script>

<knit-img src="cat.png" alt="My cat"></knit-img>
```

### Hide something underneath

Whatever you put inside the tag stays covered until the last stitch is off. Spoilers, birthday messages, launch dates, a 404 page:

```html
<style>knit-img:not(:defined) { visibility: hidden }</style>

<knit-img text="Spoiler">
  <p>The butler did it.</p>
</knit-img>
```

On the [demo page](https://jonasboos.github.io/stockinette/#make) you can knit a few words, hide a message and send it as a link. The message lives in the link itself, so there is no server.

<p align="center"><img src="media/words.webp" width="840" alt="Three knitted panels with winter jumper patterns: Happy birthday, It works on my machine, No meetings"></p>

### Knit an image that is already on the page

```js
import stockinette from './stockinette.js';

const knit = stockinette('img.hero', { stitches: 90 });
knit.addEventListener('unravelled', () => console.log('all gone'));
```

## Options

| Attribute | Default | |
| --- | --- | --- |
| `src` | | Picture to knit. Other sites must allow it with CORS, otherwise the plain picture is shown, with anything you put inside the tag below it (from 1.0.1). |
| `text` | | Words to knit instead, framed with pattern bands. |
| `alt` | | Description for screen readers. |
| `stitches` | `72` | Stitches across a picture, 12 to 240. Words set their own width. |
| `colors` | `8` | Balls of yarn for a picture, 1 to 24. |
| `palette` | | Three colours for `text`: background, letters, accent. Hex or CSS names, separated by commas. |
| `ground` | `#f3ead8` | Yarn for transparent pixels. |
| `loose` | | Keep a half-pulled piece as it is instead of knitting it back. |

| Method | |
| --- | --- |
| `pull(seconds)` | Unravel without a pointer. The promise resolves when it is over, also if somebody interrupts it. |
| `knit()` | Knit it back. Returns the same kind of promise. |
| `chart()` | A printable knitting chart as an SVG string. |
| `png(cell)` | The fabric as a PNG blob. |
| `progress`, `open` | How much is undone, from 0 to 1, and whether it all is. |

Call these after `ready`. Events: `ready`, `unravel` (with `detail.progress`), `unravelled`, `knitted`, `error`.

The building blocks are exported too: `toGrid`, `textGrid`, `chart`, `render`, `clip` (records a video) and the `Knit` class, which draws to any canvas. Types are in [stockinette.d.ts](stockinette.d.ts).

### With a coding agent

```bash
npx skills add jonasboos/stockinette
```

## Knit it for real

`chart()` and the demo page give you a chart with row numbers, symbols, stitch counts and the longest float. The cat is 72 stitches by 86 rows, about 33 × 29 cm in DK weight yarn. Nobody has test-knitted one yet. If you do, please [open an issue with a photo](https://github.com/jonasboos/stockinette/issues/new).

## How it works

- **Colours.** Each stitch votes with the pixels under it, so edges stay crisp instead of turning into blends. The yarn colours come from k-means in OKLab, and the same picture always gives the same result.
- **Stitches.** A stitch is two tubes of three-ply yarn along a curve, lit per pixel once and then stamped with Canvas 2D. There are no image textures.
- **Yarn.** A rope simulation with up to 1,700 nodes. It slides through your hand, so you can keep pulling.
- **Cost.** Only the rows near the working edge are redrawn. An untouched piece sways for a few seconds now and then as a hint. Whenever the yarn lies still, the animation loop stops.

## Good to know

- The freed yarn is shorter than the real thing. A real piece of this size would bury your screen.
- With "reduce motion" switched on, the piece does not sway, and the buttons skip the animation.
- There is a keyboard button on every piece. Covered content is hidden from screen readers until it is uncovered.
- A cover is not a lock. Anyone can read the page source or the link.

## Related

[window-sweaters](https://github.com/saragordic/window-sweaters) knits borders around your Mac windows, [yarn-world](https://github.com/krisyangdev/yarn-world) is a knitted island in three.js, and [sweaterify](https://github.com/kosamari/sweaterify) turns pictures into knitting patterns.

## Contributing

`python3 -m http.server` and `node --test` are the whole setup. See [CONTRIBUTING.md](CONTRIBUTING.md).

MIT licence
