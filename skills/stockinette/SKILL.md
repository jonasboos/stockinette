---
name: stockinette
description: Turn an image or a few words into knitted fabric on a web page that visitors can unravel by pulling the loose yarn, optionally revealing hidden content. Use for playful covers, spoilers, greeting pages, countdown or 404 pages, and knitting charts.
---

# stockinette

One ES module, no dependencies, defines `<knit-img>`.

```html
<script type="module" src="https://cdn.jsdelivr.net/gh/jonasboos/stockinette@1/stockinette.js"></script>
<style>knit-img:not(:defined) { visibility: hidden }</style>
<knit-img src="/cat.png" alt="A cat" stitches="72" colors="8"></knit-img>
<knit-img text="Pull me" palette="#1d4e57,#f4e6cb,#d9603b"><p>Revealed at the end</p></knit-img>
```

## Rules that prevent the usual mistakes

- The element fills the width of its container. Set a width on it or its parent, and leave about 30 px free on the right, because the loose yarn hangs there.
- Use `src` for a picture or `text` for words, not both. `palette` only applies to `text` and needs exactly three colours. `stitches` and `colors` are for `src`: the width of a `text` piece follows from the words.
- Pictures from another origin need CORS headers. Without them the plain picture is shown and an `error` event fires. Covered content then appears below the picture (from 1.0.1).
- Strong shapes and few colours knit best. For a photo, raise `stitches` to 100 to 140 and `colors` to 10 to 14.
- Always set `alt` for pictures.
- Keep the `:not(:defined)` style, otherwise covered content flashes up before the script has loaded.
- Do not use it to protect secrets. The covered content is in the page source.

## Scripting

- `el.pull(seconds)` and `el.knit()` return promises. `el.progress` runs from 0 to 1, `el.open` is true when everything is off.
- Events: `ready`, `unravel` (`event.detail.progress`), `unravelled`, `knitted`, `error`.
- `el.chart()` returns a printable knitting chart as SVG text, `await el.png(16)` a PNG blob.
- `import stockinette from '.../stockinette.js'; stockinette('img.hero', { stitches: 90 })` replaces an existing image.
- Add the `loose` attribute if a half-pulled piece should stay that way.

## Check your work

Load the page, wait until `el.grid` is set (or for `ready` if it is not yet), take a screenshot, then call `await el.pull(2)` and take another. The hidden content should be visible and the yarn should lie at the bottom of the window.
