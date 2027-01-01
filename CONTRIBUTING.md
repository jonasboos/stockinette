# Contributing

Bug reports, pictures of things you knitted and small pull requests are all welcome.

```bash
python3 -m http.server 8080   # then open http://localhost:8080
node --test                   # Node 20 or newer, nothing to install
node tools/browser.mjs shot.png   # screenshot of the demo in headless Chrome
```

- `stockinette.js` is the whole library. It stays one file without dependencies or a build step.
- The simulation does not touch the page, so please add a test when you change it.
- `test/browser.test.js` checks the page itself in headless Chrome. It needs Node 22 or newer and an installed Chrome or Chromium (`CHROME_PATH` helps to find it), and is skipped with a reason otherwise.
- For anything you can see, add a before and after picture to the pull request.

Ideas that would fit: more pattern bands, letters for more alphabets, a purl side, cables.
