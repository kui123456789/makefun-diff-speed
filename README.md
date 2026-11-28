# Faster makefun-diff

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/kui123456789/makefun-diff-speed/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/kui123456789/makefun-diff-speed/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A faster drop-in for makefun-diff 1.0.0: `solve.js` exports `run(input)`, which
returns exactly make.fun's own patch of `{ old, new }` — same lines, same
Myers greedy search with make.fun's deletion-on-tie rule, same hunks, same
`%` lines — and `main.ts` is the harness driver that reads
`/input/cases.json` and writes `/output/answers.json`.

## How it is faster

Same algorithm, cheaper representation:

- Lines are interned to small integer ids (one `Map` for both texts), so
  every comparison in the search is an integer comparison on `Int32Array`s
  instead of a string comparison.
- The search keeps one small typed array per step `d` (`V[d]`, length
  `2d+1`, stored as `x+1` with `0` = no path, so fresh storage needs no
  fill; `Uint16Array` while the slices are under 65,535 lines).
- The middle slices are copied once, padded with unequal sentinels (`-1`
  old, `-2` new), so a snake is a single integer comparison with no bounds
  checks and stops exactly at either slice's end.
- The script is rebuilt by walking the stored `V` arrays backwards with the
  same tie-break the forward search used, so the script is the reference's
  script exactly — no per-diagonal path objects, no linked lists.

## Speed

On the practice set (4 cases, 20,000–40,000 lines each), median CPU time
over repeated runs on this machine: **~330 ms vs ~1,350 ms for the house
baseline — about 4× faster** (wall clock ~290 ms vs ~1,280 ms). An unseen
generated set measured the same way: ~370 ms vs ~1,290 ms.

## Correctness

Verified byte-for-byte against makefun-diff 1.0.0 on the practice set (4/4),
5 freshly drawn generator sets (20/20), 37 hand-written edge cases (empty
texts, bare last lines, CRLF, repeated-line runs, moved blocks, lone
surrogates) and 3,031 randomized fuzz cases — 3,083 cases, 0 differences.

## Run

```sh
node main.ts
```

No dependencies, no network, no files outside the repository. `main.ts`
runs on Node 22+ and turns V8's incremental marking off, as the house
baseline does.
