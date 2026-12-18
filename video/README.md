# Demo video build

`docs/media/airlock-demo.mp4` was built from this folder:

- `script.json`: scenes (image + narration text)
- `make-cards.cjs`: writes the title cards (rendered to PNG with headless Edge)
- `shots/`: screenshots from the live Jira demo site (not committed)
- `audio/`: narration made with Windows' built-in speech voice (not committed)
- `build.cjs`: joins everything into one MP4 plus captions (`.srt`)

To rebuild: `npm i --no-save ffmpeg-static`, then `node video/build.cjs`.
