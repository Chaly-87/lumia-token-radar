# lumia-token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Chaly-87/lumia-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Chaly-87/lumia-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Lumia Token Radar ranks every pre-token protocol in the sealed DefiLlama snapshot by an implied launch value fitted on the snapshot's own live-token comparables (Huber-reweighted log-log curve), with bootstrap rank-stability bands, launch-readiness scores and a costed six-step farm plan on every row. Validation is printed on the board, not promised: a deterministic 80/20 holdout, an ablation table, and a category term that was tested and excluded because it hurt the holdout.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
