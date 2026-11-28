// A faster drop-in for makefun-diff 1.0.0: run(input) returns exactly make.fun's own
// patch of { old, new } as one JSON string (here, the patch string itself: the
// harness JSON-encodes the answers). Same rule as the reference header states:
// lines split on "\n" only (a "\r" is part of the line, the last line may lack
// "\n"); longest common line prefix, then suffix; between them Myers's greedy
// search, furthest into the old text per diagonal, deletion on a tie, no move
// past either end, no edge pruning, every equal run followed to its end; the
// first path to reach both ends is the script. Patch: "makefun-diff/1
// old=N new=M hunks=H deleted=D inserted=I", hunks "@ os ol ns nl", lines
// prefixed = / - / +, deletions before insertions in a change run, up to 3
// kept lines around each run, runs at most 6 kept lines apart share a hunk,
// a line with no trailing newline is written with one plus a "%" line.
// Identical texts are the first line alone.
//
// Speed comes from representation, not from a different algorithm. Lines are
// interned to small integer ids (one Map for both texts, so equal lines share
// an id and every later comparison is an int comparison); the search runs on
// one small typed array per step d (V[d] length 2d+1, stored as x+1 with 0 =
// no path, so fresh storage needs no fill; Uint16 while the slices are under
// 65535 lines, Int32 otherwise), over copies of the middle slices padded
// with unequal sentinels (-1 old, -2 new) so a snake is a single integer
// comparison with no bounds checks; the script is rebuilt by walking the
// stored V arrays backwards with the same tie-break the forward search used,
// so the script is the reference's script exactly.

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;
const CONTEXT = 3;

/**
 * Intern one text's lines to ids. Terminated lines key on their content (no "\n"
 * inside a split part); the one bare last line, if any, keys on content + "\n",
 * which no terminated line's key can equal. strs[id] holds the line's content
 * without any trailing newline. Returns { ids, bare }.
 */
function tokenize(text, ids, strs) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const bare = parts[last] !== '';
  const count = last + (bare ? 1 : 0);
  const out = new Int32Array(count);
  for (let i = 0; i < last; i++) {
    const s = parts[i];
    let id = ids.get(s);
    if (id === undefined) { id = strs.length; ids.set(s, id); strs.push(s); }
    out[i] = id;
  }
  if (bare) {
    const s = parts[last];
    const key = s + '\n';
    let id = ids.get(key);
    if (id === undefined) { id = strs.length; ids.set(key, id); strs.push(s); }
    out[last] = id;
  }
  return { ids: out, bare };
}

/**
 * The edit runs of the middle slices A[a0..a0+N) into B[b0..b0+M), as
 * [kind, count] in order (kind 0 keep, 1 delete, 2 insert). Faithful Myers:
 * Vs[d] is a typed array of length 2d+1 holding, at index k+d, the
 * old-lines-consumed count x after d edits and the snake on diagonal k
 * (y = x - k), stored as x+1 (0 when that diagonal has no path); the choice
 * at each step is the candidate further into the old text, deletion on a tie.
 */
function myersRuns(A, a0, N, B, b0, M) {
  if (N === 0) return M === 0 ? [] : [[INSERT, M]];
  if (M === 0) return [[DELETE, N]];
  // x+1 must fit the V element type; the generator's slices are far under the
  // Uint16 ceiling, and anything larger falls back to Int32.
  const VArray = N <= 65534 && M <= 65534 ? Uint16Array : Int32Array;

  // Padded copies of the middle slices: Ap[N] = -1, Bp[M] = -2, two sentinels
  // that never equal each other or any line id, so a snake is one comparison
  // and stops exactly at either slice's end.
  const Ap = new Int32Array(N + 1);
  Ap.set(A.subarray(a0, a0 + N));
  Ap[N] = -1;
  const Bp = new Int32Array(M + 1);
  Bp.set(B.subarray(b0, b0 + M));
  Bp[M] = -2;

  const Vs = [];
  // d = 0: the snake from (0, 0).
  let v = new VArray(1);
  let x = 0;
  let y = 0;
  while (Ap[x] === Bp[y]) { x++; y++; }
  v[0] = x + 1;
  Vs.push(v);
  let D = 0;
  let K = 0;
  if (x < N || y < M) {
    let found = false;
    for (let d = 1; d <= N + M && !found; d++) {
      v = new VArray(2 * d + 1);
      const prev = Vs[d - 1];
      // k = -d: insertion only, from diagonal -(d-1) at prev[0].
      {
        const si = prev[0];
        if (si > 0 && si - 1 + d <= M) { // insertion reaches a new line only while y < M
          let xx = si - 1;
          let yy = xx + d;
          while (Ap[xx] === Bp[yy]) { xx++; yy++; }
          v[0] = xx + 1;
          if (xx >= N && yy >= M) { D = d; K = -d; found = true; }
        }
      }
      if (!found) {
        // Middle diagonals: k = -d+2 .. d-2, both candidates in range.
        // v index iv = k+d runs 2, 4, .., 2d-2; deletion reads prev[iv-2], insertion prev[iv].
        let k = -d + 2;
        for (let iv = 2; iv <= 2 * d - 2; iv += 2, k += 2) {
          let sd = prev[iv - 2];
          let si = prev[iv];
          if (sd > N) sd = 0; // deletion past the old text's end is no candidate
          if (si > M + k + 1) si = 0; // insertion past the new text's end is no candidate
          if (sd === 0 && si === 0) continue;
          let xx = sd >= si ? sd : si - 1; // deletion wins the tie (same x either way there)
          let yy = xx - k;
          while (Ap[xx] === Bp[yy]) { xx++; yy++; }
          v[iv] = xx + 1;
          if (xx >= N && yy >= M) { D = d; K = k; found = true; break; }
        }
      }
      if (!found) {
        // k = d: deletion only, from diagonal d-1 at prev[2d-2].
        const sd = prev[2 * d - 2];
        if (sd > 0 && sd <= N) {
          let xx = sd;
          let yy = xx - d;
          while (Ap[xx] === Bp[yy]) { xx++; yy++; }
          v[2 * d] = xx + 1;
          if (xx >= N && yy >= M) { D = d; K = d; found = true; }
        }
      }
      Vs.push(v);
    }
    if (!found) throw new Error('makefun-diff: the search ended without reaching both ends');
  }

  // Walk back from (D, K): at each step recompute the forward choice from the
  // stored V arrays, take the snake before the edit, then the edit itself.
  const rev = []; // [kind, count], from the end backwards
  let d = D;
  let k = K;
  x = Vs[D][K + D] - 1;
  while (d > 0) {
    const prev = Vs[d - 1];
    const pm = d - 1;
    let isDel;
    let kPrev;
    if (k === -d) { isDel = false; kPrev = k + 1; }
    else if (k === d) { isDel = true; kPrev = k - 1; }
    else {
      let sd = prev[k - 1 + pm];
      let si = prev[k + 1 + pm];
      if (sd > N) sd = 0;
      if (si > M + k + 1) si = 0;
      const byDel = sd > 0 ? sd : -2; // deletion candidate's x (px+1 = stored value)
      const byIns = si > 0 ? si - 1 : -2; // insertion candidate's x
      if (byDel >= byIns) { isDel = true; kPrev = k - 1; } else { isDel = false; kPrev = k + 1; }
    }
    const xPre = isDel ? prev[k - 1 + pm] : prev[k + 1 + pm] - 1;
    const keep = x - xPre;
    if (keep > 0) rev.push([KEEP, keep]);
    rev.push([isDel ? DELETE : INSERT, 1]);
    x = prev[kPrev + pm] - 1;
    k = kPrev;
    d--;
  }
  if (x > 0) rev.push([KEEP, x]); // the d = 0 snake
  const runs = [];
  for (let i = rev.length - 1; i >= 0; i--) {
    const r = rev[i];
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === r[0]) last[1] += r[1];
    else runs.push([r[0], r[1]]);
  }
  return runs;
}

/** make.fun's own patch of input.old into input.new. */
export function run(input) {
  const ids = new Map();
  const strs = [];
  const a = tokenize(input.old, ids, strs);
  const b = tokenize(input.new, ids, strs);
  const A = a.ids;
  const B = b.ids;
  const n = A.length;
  const m = B.length;

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  const minNM = n < m ? n : m;
  while (prefix < minNM && A[prefix] === B[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && A[n - 1 - suffix] === B[m - 1 - suffix]) suffix++;
  const mid = myersRuns(A, prefix, n - prefix - suffix, B, prefix, m - prefix - suffix);

  const runs = [];
  const pushRun = (kind, count) => {
    if (count <= 0) return;
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === kind) last[1] += count;
    else runs.push([kind, count]);
  };
  pushRun(KEEP, prefix);
  for (const r of mid) pushRun(r[0], r[1]);
  pushRun(KEEP, suffix);

  // The change runs: each a stretch of deletions and insertions between two kept lines.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r[0] === KEEP) { o += r[1]; p += r[1]; continue; }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r[0] === DELETE) { c.dels += r[1]; o += r[1]; deleted += r[1]; }
    else { c.ins += r[1]; p += r[1]; inserted += r[1]; }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  // A line as the patch writes it: strs[id] is the content without its "\n";
  // only a bare last line lacks one, and it is written with one plus a "%" line.
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = first.o - CONTEXT < 0 ? 0 : first.o - CONTEXT;
    const newStart = first.p - (first.o - oldStart);
    const after = n - (last.o + last.dels) < CONTEXT ? n - (last.o + last.dels) : CONTEXT;
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push('=' + strs[A[at]] + (at === n - 1 && a.bare ? '\n%\n' : '\n'));
      for (let i = 0; i < c.dels; i++) out.push('-' + strs[A[c.o + i]] + (c.o + i === n - 1 && a.bare ? '\n%\n' : '\n'));
      for (let i = 0; i < c.ins; i++) out.push('+' + strs[B[c.p + i]] + (c.p + i === m - 1 && b.bare ? '\n%\n' : '\n'));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push('=' + strs[A[at]] + (at === n - 1 && a.bare ? '\n%\n' : '\n'));
  }
  return out.join('');
}
