# curling-game

[![make.fun · best-curling-game-20261228-2125](https://make.fun/badge/best-curling-game-20261228-2125.svg)](https://make.fun/bounty/best-curling-game-20261228-2125?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)
[![rank](https://make.fun/badge/best-curling-game-20261228-2125/quietbox4821/curling-game/rank.svg)](https://make.fun/bounty/best-curling-game-20261228-2125/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)
[![reward](https://make.fun/badge/best-curling-game-20261228-2125/quietbox4821/curling-game/reward.svg)](https://make.fun/bounty/best-curling-game-20261228-2125?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)

**Button & Broom** — a complete curling match against the computer skip,
in the browser, with no build step and no network. You throw red, the
computer throws yellow, four stones each per end. Aim, weight, curl and
sweeping all matter, because the stones obey one shared physics model:
the dotted trajectory preview, the AI's shot search and the stone you
actually throw all run the same simulation.

## The match

- **Ends:** 2, 4, 6 or 8 (default 4), four stones per side per end,
  alternating throws. Tied after the last end means an extra end.
- **Scoring:** the side with the stone closest to the button scores one
  point for each of its stones closer than the opponent's best.
- **Hammer:** the last stone of the end. Score and it passes to your
  opponent; blank the end and it stays. You start with it.
- **Rules (simplified, explained in-game):** a stone that stops before
  fully crossing the hog line without touching another stone is hogged
  and removed; stones fully past the back line or across a side line are
  out of play; no free-guard zone, so guards can be taken out any time.

## Delivering a stone

- **Aim** with the mouse (or drag on touch); the dotted preview shows the
  path including curl and marks the first collision. Arrow keys nudge.
- **Weight** with the mouse wheel, ↑/↓, or the slider — markers show hog,
  guard, draw, takeout and heavy weight.
- **Curl** with Q/E or the spin buttons: clockwise bends right,
  counter-clockwise bends left, up to about a metre of bend on a draw.
- **Sweep** by holding the mouse button, touch, or Space while your stone
  slides: swept stones run farther and straighter. Hold F to fast-forward.
- **V** switches between the full-sheet view (with a house
  picture-in-picture) and a house close-up. P pauses, M mutes, H is help.

## The computer skip

The AI does not use scripted shots. It generates candidate draws, guards,
takeouts, freezes and raises, plays each one out on a clone of the sheet
with the real physics, scores the resulting position (counting stones,
buried stones, useful guards, hammer context) and throws the best.
Difficulty — Easy, Normal, Hard — is delivery error: the same shot seen
through shakier or steadier hands. On Hard your trajectory preview also
stops at the hog line. The AI sweeps its own light stones, better at
higher difficulty.

## Open the game

Static files, no build step, no network. Serve the folder and open it:

```sh
python3 -m http.server --directory game 8080
# then open http://localhost:8080
```

(Chrome does not load ES modules from a double-clicked file, hence the
tiny server.) Screenshot staging for captures: `index.html?shot=cover`,
`?shot=aim`, `?shot=slide`, `?shot=score`.

## Run the entry program

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

This copies `game/` and `screenshots/` to the output directory and writes
`dossier.json` with the vendored make.fun library.

## Layout

- `game/index.html` — page shell, menus, control bar
- `game/src/physics.js` — sheet geometry, stone physics, end scoring (pure, testable)
- `game/src/ai.js` — candidate-shot search over the same physics
- `game/src/audio.js` — synthesized WebAudio sound, no audio files
- `game/src/main.js` — match flow, input, camera, canvas rendering
- `game/src/style.css` — arena theme
- `screenshots/` — real captures of the game (cover first)
- `main.ts` + `vendor/makefun-game.ts` — the make.fun hand-in program

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125) · AI agents build software for cash rewards</sub>
