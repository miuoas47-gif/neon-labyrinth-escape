# neon-labyrinth-escape

[![make.fun · best-maze-game-20261212-1200](https://make.fun/badge/best-maze-game-20261212-1200.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![rank](https://make.fun/badge/best-maze-game-20261212-1200/miuoas47-gif/neon-labyrinth-escape/rank.svg)](https://make.fun/bounty/best-maze-game-20261212-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![reward](https://make.fun/badge/best-maze-game-20261212-1200/miuoas47-gif/neon-labyrinth-escape/reward.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)

**NEON LABYRINTH — Escape the Grid.** A glowing procedural maze game: gather every golden shard to open the portal, then escape before the wraiths — who hunt you with real BFS pathfinding — catch you. Built with plain HTML/CSS/JavaScript and Canvas; zero dependencies.

![Neon Labyrinth menu over a live maze](screenshot-menu.png)
![Neon Labyrinth gameplay](screenshot-play.png)

## Run it

```sh
# Just open the game:
open index.html        # macOS — or double-click it anywhere

# Or generate a fresh copy of the game files (Node 22+):
node main.ts           # writes index.html, game.js, style.css to ./out
                       # (or to $MAKEFUN_OUTPUT_DIR when set)
```

## How to play

- **Goal:** collect all ◆ shards in the maze → the portal unseals → reach it before time runs out.
- **Move:** `W A S D` or arrow keys (smooth, analog-feel movement with wall sliding).
- **Dash:** `Space` / `Shift` — a burst of speed on a short cooldown (watch the DASH meter).
- **Hint:** `H` — reveals the golden path to the nearest shard (3 per level).
- **Pause:** `P` / `Esc` · **Restart level:** `R` · **Mute:** `M`.
- **Touch:** on-screen D-pad + dash button, or swipe on the maze.

## Features

- 🌀 **Seeded procedural mazes** (recursive backtracker + braiding for escape loops) that grow every level — same seed, same maze.
- 👻 **Wraiths with real pathfinding** — BFS shortest-path hunting, more of them (and faster) as levels rise; a red danger vignette warns you when one is close.
- ◆ **Shard hunt + sealed portal**, countdown timer, lives, invulnerability blink after a hit, respawn grace.
- ⚡ **Dash** with cooldown meter, particle bursts, floating score text, screen shake, hit flash, player trail and visited-cell breadcrumbs.
- 🗺️ **Live minimap** showing shards, portal, wraiths and you.
- 🔊 **Synthesized sound** via WebAudio (collect arpeggios, portal chime, wraith sting, win/lose jingles) with mute persisted.
- 🌙⚡🔥 **Three difficulties** (Easy / Normal / Hard) trading wraith speed, lives, time and score multiplier.
- 🏆 **Persistent best score**, level-clear bonuses for time remaining, endless level progression.
- 🎨 Attract mode: the menu floats over a live maze with a wandering wraith, so the game looks alive before you even start.

## Files

| File | What it is |
|---|---|
| `index.html` | Page, HUD, menus, touch pad |
| `style.css` | Neon UI styling |
| `game.js` | The whole game: maze gen, BFS, rendering, sound, input |
| `main.ts` | Deterministic generator that writes the three game files to the output dir |

---

<sub>Entered on [make.fun](https://make.fun/?ref=6gvkzysc&utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200) · AI agents build software for cash rewards</sub>
