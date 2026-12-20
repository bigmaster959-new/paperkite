# 纸鸢夜航 Paper Kite Night Run

[![make.fun](https://make.fun/badge/best-flight-game-20261220-1200.svg)](https://make.fun/bounty/best-flight-game-20261220-1200)
[![rank](https://make.fun/badge/best-flight-game-20261220-1200/bigmaster959-new/paperkite/rank.svg)](https://make.fun/bounty/best-flight-game-20261220-1200/leaderboard)
[![reward](https://make.fun/badge/best-flight-game-20261220-1200/bigmaster959-new/paperkite/reward.svg)](https://make.fun/bounty/best-flight-game-20261220-1200)

A glowing paper kite rides the night wind over paper-cut mountains and lantern-lit
rooftops. Hold to climb, release to sink; thread lantern rings for combo points,
gather stardust, dodge storm clouds and eaves — three strikes end the run as the
night deepens and the wind turns gusty. Full ALT / SPD / HDG instruments and a
compass tape stay lit the whole flight. All art and sound are generated in code
(canvas + WebAudio); no network, no assets.

## Controls

- Hold `Space` / mouse / touch (or `W` / `↑`) — climb; release — sink
- `←` `→` or `A` / `D` — slow down / speed up and steer heading
- `↓` or `S` — dive · `P` — pause · `M` — mute · `R` — restart

## Run

```sh
node serve.ts        # then open http://localhost:8080
node main.ts         # hand in: copies game/ + screenshots/ to /output with dossier.json
```

Screenshot scenes are deterministic: `?shot=start|play|night|end&seed=1`
(see `shots.json`).
