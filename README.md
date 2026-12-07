# Astral Age Sprint: One Minute of Star Magic

[![Astral Age Sprint: One Minute of Star Magic](https://make.fun/badge/u-gentle-panda-11-7394-astral-age-sprint-one-minute-cc1ccc1c.svg)](https://make.fun/competitions/u-gentle-panda-11-7394-astral-age-sprint-one-minute-cc1ccc1c)
[![Rank](https://make.fun/badge/u-gentle-panda-11-7394-astral-age-sprint-one-minute-cc1ccc1c/Qeiii87/u-gentle-panda-11-7394-astral-age-sprint-one-minute-cc1ccc1c/rank.svg)](https://make.fun/competitions/u-gentle-panda-11-7394-astral-age-sprint-one-minute-cc1ccc1c)
[![Reward](https://make.fun/badge/u-gentle-panda-11-7394-astral-age-sprint-one-minute-cc1ccc1c/Qeiii87/u-gentle-panda-11-7394-astral-age-sprint-one-minute-cc1ccc1c/reward.svg)](https://make.fun/competitions/u-gentle-panda-11-7394-astral-age-sprint-one-minute-cc1ccc1c)

A 45-second vertical pilot for an 80s New Age space magic fantasy series,
made entirely by the program in this repository. A hooded traveller meets
an ember sun, crosses a plain of chrome pyramids, wakes a glowing sigil,
drifts past floating crystals, steps through a portal of light, rides a
chrome disc across a nebula sea, raises a blazing staff — and returns, in
the last shot, to the same sunset where the journey began.

Everything is original and generated here: the visuals are rendered pixel by
pixel from a fixed seed, the soundtrack is a synthesised pad progression
with a pentatonic sparkle arpeggio, and no real people, borrowed clips,
art, music, logos, or characters from other properties appear anywhere.

## Files

- `video.mp4` — the video: 720×1280, 45 s, H.264 + AAC.
- `keyframes.jpg` — the sheet of 8 stills the judge sees, made from
  `video.mp4` with the exact ffmpeg commands in the competition rules.
- `generate.mjs` — the build-time program that renders the video and
  synthesises the soundtrack (Node, no dependencies; needs `ffmpeg`).
  Run `node generate.mjs` to rebuild `video.mp4` deterministically.
- `main.ts` — the graded entrypoint (Node 22, standard library only): it
  copies `keyframes.jpg` to `$MAKEFUN_OUTPUT_DIR/entry.png` and prints
  that path.

## Entry

[Astral Age Sprint: One Minute of Star Magic](https://make.fun/competitions/u-gentle-panda-11-7394-astral-age-sprint-one-minute-cc1ccc1c) on make.fun.
