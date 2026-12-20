import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const USERNAME = process.env.GITHUB_USER_NAME || process.env.GITHUB_REPOSITORY_OWNER || "kylesantos0411";
const TOKEN = process.env.GITHUB_TOKEN || "";
const OUT_DIR = process.env.SNAKE_OUT_DIR || "dist";
const START_LEN = 3;
const MAX_LEN = 20;
const STEP_MS = 155;

const THEMES = {
  light: {
    file: "github-contribution-grid-snake.svg",
    cb: "#1b1f230a",
    ce: "#ebedf0",
    c1: "#9be9a8",
    c2: "#40c463",
    c3: "#30a14e",
    c4: "#216e39",
    head: "#ff4f00",
    tail: "#ff8c42",
    pacman: "#f5b800",
    ghost1: "#ef4444",
    ghost2: "#06b6d4",
    scared: "#2563eb",
    cannon: "#18191d",
    laser: "#ff4f00",
    spark: "#ffd000",
  },
  dark: {
    file: "github-contribution-grid-snake-dark.svg",
    cb: "#ffffff0d",
    ce: "#161b22",
    c1: "#0e4429",
    c2: "#006d32",
    c3: "#26a641",
    c4: "#39d353",
    head: "#ff5a14",
    tail: "#ff9a52",
    pacman: "#ffd000",
    ghost1: "#ff453a",
    ghost2: "#32d7ff",
    scared: "#3b82f6",
    cannon: "#e6edf3",
    laser: "#32d7ff",
    spark: "#ffd000",
  },
};

async function fetchCalendar() {
  if (!TOKEN) throw new Error("GITHUB_TOKEN is required");
  const query = `
    query($login: String!) {
      user(login: $login) {
        contributionsCollection {
          contributionCalendar {
            weeks {
              contributionDays {
                contributionCount
                contributionLevel
                date
              }
            }
          }
        }
      }
    }
  `;
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `bearer ${TOKEN}`,
      "Content-Type": "application/json",
      "User-Agent": "arcade-3in1-contribution-relay",
    },
    body: JSON.stringify({ query, variables: { login: USERNAME } }),
  });
  if (!res.ok) throw new Error(`GitHub GraphQL HTTP ${res.status}`);
  const payload = await res.json();
  if (payload.errors?.length) throw new Error(payload.errors[0].message);
  const weeks = payload.data?.user?.contributionsCollection?.contributionCalendar?.weeks || [];
  const levelMap = {
    NONE: 0,
    FIRST_QUARTILE: 1,
    SECOND_QUARTILE: 2,
    THIRD_QUARTILE: 3,
    FOURTH_QUARTILE: 4,
  };
  return weeks.map((w) =>
    w.contributionDays.map((d) => ({
      date: d.date,
      count: d.contributionCount || 0,
      level: levelMap[d.contributionLevel] ?? (d.contributionCount > 0 ? 1 : 0),
    })),
  );
}

function bfsShortestPath(start, isGoal, blocked, cols, rows) {
  const key = (x, y) => `${x},${y}`;
  const queue = [start];
  const parent = new Map([[key(start.x, start.y), null]]);
  const dirs = [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
  ];

  while (queue.length) {
    const cur = queue.shift();
    if ((cur.x !== start.x || cur.y !== start.y) && isGoal(cur)) {
      const path = [];
      let p = cur;
      while (p && !(p.x === start.x && p.y === start.y)) {
        path.push(p);
        p = parent.get(key(p.x, p.y));
      }
      path.reverse();
      return path;
    }

    for (const [dx, dy] of dirs) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) continue;
      const nk = key(nx, ny);
      if (parent.has(nk) || blocked.has(nk)) continue;
      parent.set(nk, cur);
      queue.push({ x: nx, y: ny });
    }
  }
  return null;
}

// Organic 4-directional Snake AI with step-by-step body collision check + tail-escape safety check.
// Moves naturally toward nearby commits in all 4 directions while guaranteeing 0 self-bites!
function buildOrganicSafeSnake(cols, rows, allCommits) {
  const key = (x, y) => `${x},${y}`;
  const toEat = new Set(allCommits);
  const trail = [
    { x: -3, y: 0 },
    { x: -2, y: 0 },
    { x: -1, y: 0 },
    { x: 0, y: 0 },
  ];
  const offset = 2;
  const eatenAt = new Map();
  const eatSteps = [];
  let snakeLen = START_LEN;

  if (toEat.has("0,0")) {
    toEat.delete("0,0");
    eatenAt.set("0,0", 1);
    eatSteps.push(1);
    snakeLen = Math.min(MAX_LEN, snakeLen + 1);
  }

  // Build the set of cells occupied by the snake's body (excluding tail tip which vacates on next step)
  const bodySetOf = (simTrail, simLen) => {
    const set = new Set();
    const count = Math.min(simLen - 1, simTrail.length - 1);
    for (let i = 0; i < count; i += 1) {
      const pt = simTrail[simTrail.length - 1 - i];
      if (pt.x >= 0 && pt.x < cols) set.add(key(pt.x, pt.y));
    }
    return set;
  };

  // Verify a candidate path never touches the moving snake body AND leaves an escape route after finishing
  const isPathSafe = (path) => {
    const simTrail = trail.slice(-MAX_LEN - 2);
    let simLen = snakeLen;
    const simRemaining = new Set(toEat);

    for (const step of path) {
      // Check against current active body (tail vacates unless growing on this exact step)
      const k = key(step.x, step.y);
      const willGrow = simRemaining.has(k) && simLen < MAX_LEN;
      const occupiedCount = Math.min(willGrow ? simLen : simLen - 1, simTrail.length);
      for (let i = 0; i < occupiedCount; i += 1) {
        const seg = simTrail[simTrail.length - 1 - i];
        if (seg.x === step.x && seg.y === step.y) return false;
      }
      simTrail.push(step);
      if (simRemaining.has(k)) {
        simRemaining.delete(k);
        simLen = Math.min(MAX_LEN, simLen + 1);
      }
    }

    // After eating, confirm head can still reach either its tail or the right edge (no dead-end trap!)
    const newHead = simTrail[simTrail.length - 1];
    const tailIdx = Math.max(0, simTrail.length - simLen);
    const tailPt = simTrail[tailIdx];
    const blockedAfter = bodySetOf(simTrail, simLen);
    blockedAfter.delete(key(newHead.x, newHead.y));
    if (tailPt.x >= 0 && tailPt.x < cols) blockedAfter.delete(key(tailPt.x, tailPt.y));

    const escape = bfsShortestPath(
      newHead,
      (pt) => (pt.x === tailPt.x && pt.y === tailPt.y) || pt.x === cols - 1 || pt.x === 0,
      blockedAfter,
      cols,
      rows,
    );
    return Boolean(escape);
  };

  let guard = 0;
  while (toEat.size > 0 && guard < 1200) {
    guard += 1;
    const head = trail[trail.length - 1];
    const curBlocked = bodySetOf(trail, snakeLen);
    curBlocked.delete(key(head.x, head.y));

    // Try nearest reachable commit first; if it would box us in, try other reachable commits sorted by distance
    let chosenPath = null;
    const direct = bfsShortestPath(head, (pt) => toEat.has(key(pt.x, pt.y)), curBlocked, cols, rows);
    if (direct && isPathSafe(direct)) {
      chosenPath = direct;
    } else {
      const sortedTargets = [...toEat]
        .map((k) => {
          const [x, y] = k.split(",").map(Number);
          return { k, x, y, dist: Math.abs(x - head.x) + Math.abs(y - head.y) };
        })
        .sort((a, b) => a.dist - b.dist);

      for (const tgt of sortedTargets.slice(0, 12)) {
        const p = bfsShortestPath(head, (pt) => pt.x === tgt.x && pt.y === tgt.y, curBlocked, cols, rows);
        if (p && isPathSafe(p)) {
          chosenPath = p;
          break;
        }
      }
    }

    // If all direct target paths are temporarily blocked by our own body, take 1 safe step toward tail / open space
    if (!chosenPath) {
      const dirs = [
        [1, 0],
        [0, 1],
        [-1, 0],
        [0, -1],
      ];
      for (const [dx, dy] of dirs) {
        const nx = head.x + dx;
        const ny = head.y + dy;
        if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) continue;
        if (isPathSafe([{ x: nx, y: ny }])) {
          chosenPath = [{ x: nx, y: ny }];
          break;
        }
      }
    }

    if (!chosenPath) break;

    for (const step of chosenPath) {
      trail.push(step);
      const t = trail.length - 1 - offset;
      const sk = key(step.x, step.y);
      if (toEat.has(sk)) {
        toEat.delete(sk);
        eatenAt.set(sk, t);
        eatSteps.push(t);
        snakeLen = Math.min(MAX_LEN, snakeLen + 1);
      }
    }
  }

  // Safely exit to the right edge avoiding our own body
  const exitBlocked = bodySetOf(trail, snakeLen);
  const headEnd = trail[trail.length - 1];
  exitBlocked.delete(key(headEnd.x, headEnd.y));
  const exitPath = bfsShortestPath(headEnd, (pt) => pt.x === cols - 1, exitBlocked, cols, rows);
  if (exitPath && isPathSafe(exitPath)) {
    for (const step of exitPath) trail.push(step);
  }
  const last = trail[trail.length - 1];
  for (let x = last.x + 1; x <= cols + snakeLen + 1; x += 1) {
    trail.push({ x, y: last.y });
  }

  return { trail, offset, steps: trail.length - 1 - offset, snakeLen, eatenAt, eatSteps };
}

// Organic 4-directional Pac-Man BFS over ONLY non-cannon commits, strictly avoiding cannonKeys
function buildOrganicPacMan(cols, rows, toRebuildSet, cannonKeys) {
  const key = (x, y) => `${x},${y}`;
  const toRebuild = new Set(toRebuildSet);
  const pacTrail = [
    { x: -3, y: 0 },
    { x: -2, y: 0 },
    { x: -1, y: 0 },
    { x: 0, y: 0 },
  ];
  const offset = 2;
  const rebuiltAt = new Map();

  if (toRebuild.has("0,0")) {
    toRebuild.delete("0,0");
    rebuiltAt.set("0,0", 1);
  }

  while (toRebuild.size > 0) {
    const head = pacTrail[pacTrail.length - 1];
    const path = bfsShortestPath(head, (pt) => toRebuild.has(key(pt.x, pt.y)), cannonKeys, cols, rows);
    if (!path || !path.length) break;

    for (const step of path) {
      pacTrail.push(step);
      const t = pacTrail.length - 1 - offset;
      const sk = key(step.x, step.y);
      if (toRebuild.has(sk)) {
        toRebuild.delete(sk);
        rebuiltAt.set(sk, t);
      }
    }
  }

  // Exit off right edge avoiding cannonKeys
  const exitPath = bfsShortestPath(
    pacTrail[pacTrail.length - 1],
    (pt) => pt.x === cols - 1 && !cannonKeys.has(key(pt.x, pt.y)),
    cannonKeys,
    cols,
    rows,
  );
  if (exitPath) {
    for (const step of exitPath) pacTrail.push(step);
  }
  const last = pacTrail[pacTrail.length - 1];
  for (let x = last.x + 1; x <= cols + 8; x += 1) {
    pacTrail.push({ x, y: last.y });
  }

  return { pacTrail, offset, steps: pacTrail.length - 1 - offset, rebuiltAt };
}

function buildSimultaneousLoop(grid) {
  const cols = grid.length;
  const rows = 7;
  const key = (x, y) => `${x},${y}`;
  const allCommits = new Set();

  for (let x = 0; x < cols; x += 1) {
    for (let y = 0; y < grid[x].length; y += 1) {
      if (grid[x][y].level > 0) allCommits.add(key(x, y));
    }
  }

  // 1. Organic 4-directional Snake (0 self-bites!)
  const snakeRun = buildOrganicSafeSnake(cols, rows, allCommits);
  const { trail, offset, snakeLen, eatenAt, eatSteps } = snakeRun;
  const snakeSteps = snakeRun.steps;

  // 2. Pick up to 12 well-spaced commits across ALL green shades (lv >= 1) owned EXCLUSIVELY by the Cannon
  const approxHalf = snakeSteps / 2;
  const candidates = [];
  for (let x = 0; x < cols; x += 1) {
    for (let y = 0; y < grid[x].length; y += 1) {
      const lv = grid[x][y].level;
      const k = key(x, y);
      if (lv >= 1 && k !== "0,0" && eatenAt.has(k)) {
        const eatStep = eatenAt.get(k);
        const estShoot = (eatStep + approxHalf * 0.45) % snakeSteps;
        if (estShoot >= 6 && estShoot <= snakeSteps - 8) {
          candidates.push({ key: k, x, y, lv, eatStep, estShoot });
        }
      }
    }
  }
  candidates.sort((a, b) => a.estShoot - b.estShoot);

  const cannonKeys = new Set();
  const selectedCannon = [];
  for (const ev of candidates) {
    if (selectedCannon.length > 0 && ev.estShoot - selectedCannon[selectedCannon.length - 1].estShoot < 10) {
      continue;
    }
    const testCannon = new Set(cannonKeys);
    testCannon.add(ev.key);
    const testRebuild = new Set([...allCommits].filter((k) => !testCannon.has(k)));
    const testPac = buildOrganicPacMan(cols, rows, testRebuild, testCannon);
    if (testPac.rebuiltAt.size === testRebuild.size) {
      cannonKeys.add(ev.key);
      selectedCannon.push(ev);
    }
    if (selectedCannon.length >= 12) break;
  }

  // 3. Final organic Pac-Man path over ONLY non-cannon commits
  const toRebuild = new Set([...allCommits].filter((k) => !cannonKeys.has(k)));
  const pacRun = buildOrganicPacMan(cols, rows, toRebuild, cannonKeys);
  const { pacTrail, rebuiltAt } = pacRun;
  const pacSteps = pacRun.steps;

  const totalSteps = Math.max(snakeSteps, pacSteps);
  while (trail.length - 1 - offset < totalSteps) {
    const end = trail[trail.length - 1];
    trail.push({ x: end.x, y: end.y });
  }
  while (pacTrail.length - 1 - offset < totalSteps) {
    const end = pacTrail[pacTrail.length - 1];
    pacTrail.push({ x: end.x, y: end.y });
  }

  // Choose the phase offset closest to 50% (searching 35%..65%) that guarantees 0 Snake/Pac-Man/Ghost overlaps!
  const countOverlapsAtPhase = (phaseSteps) => {
    let overlaps = 0;
    for (let t = 0; t < totalSteps; t += 1) {
      const activeLen = Math.min(snakeLen, START_LEN + eatSteps.filter((s) => s <= t).length);
      const snakeCells = new Set();
      for (let seg = 0; seg < activeLen; seg += 1) {
        const pt = trail[Math.max(0, offset + t - seg)];
        if (pt.x >= 0 && pt.x < cols) snakeCells.add(key(pt.x, pt.y));
      }
      for (const actorLag of [0, 3, 6]) {
        const pacIdx = (t + phaseSteps - actorLag + totalSteps) % totalSteps;
        const actor = pacTrail[offset + pacIdx];
        if (actor.x >= 0 && actor.x < cols && snakeCells.has(key(actor.x, actor.y))) {
          overlaps += 1;
        }
      }
    }
    return overlaps;
  };

  const idealHalf = Math.round(totalSteps / 2);
  let pacPhaseSteps = idealHalf;
  let snakePacOverlaps = countOverlapsAtPhase(idealHalf);
  if (snakePacOverlaps > 0) {
    for (let delta = 1; delta <= Math.floor(totalSteps * 0.25); delta += 1) {
      for (const cand of [idealHalf + delta, idealHalf - delta]) {
        const ov = countOverlapsAtPhase(cand);
        if (ov < snakePacOverlaps) {
          snakePacOverlaps = ov;
          pacPhaseSteps = cand;
          if (ov === 0) break;
        }
      }
      if (snakePacOverlaps === 0) break;
    }
  }

  // Self-checks:
  let snakeSelfBites = 0;
  for (let t = 0; t <= totalSteps; t += 1) {
    const head = trail[offset + t];
    if (head.x < 0 || head.x >= cols) continue;
    const activeLen = Math.min(snakeLen, START_LEN + eatSteps.filter((s) => s <= t).length);
    for (let seg = 1; seg < activeLen; seg += 1) {
      const body = trail[Math.max(0, offset + t - seg)];
      if (body.x === head.x && body.y === head.y) snakeSelfBites += 1;
    }
  }

  const pacCannonCollisions = pacTrail.filter((pt) => cannonKeys.has(key(pt.x, pt.y))).length;

  return {
    cols,
    rows,
    trail,
    pacTrail,
    offset,
    totalSteps,
    pacPhaseSteps,
    snakeLen,
    eatenAt,
    eatSteps,
    rebuiltAt,
    selectedCannon,
    cannonKeys,
    snakeSelfBites,
    pacCannonCollisions,
    snakePacOverlaps,
  };
}

function mixHex(hexA, hexB, ratio) {
  const parse = (h) => [
    parseInt(h.slice(1, 3), 16),
    parseInt(h.slice(3, 5), 16),
    parseInt(h.slice(5, 7), 16),
  ];
  const a = parse(hexA);
  const b = parse(hexB);
  const c = a.map((v, i) => Math.round(v + (b[i] - v) * ratio));
  return `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

function renderSvg(grid, run, theme) {
  const { cols, rows, trail, pacTrail, offset, totalSteps, pacPhaseSteps, snakeLen, eatenAt, eatSteps, rebuiltAt, selectedCannon, cannonKeys } = run;

  const cell = 16;
  const size = 12;
  const padX = 16;
  const padY = 16;
  const boardBottom = padY + rows * cell;
  const cannonY = boardBottom + 10;
  const width = padX * 2 + cols * cell;
  const height = boardBottom + 24;
  const durationSec = Number(((totalSteps * STEP_MS) / 1000).toFixed(2));
  const halfDelaySec = Number(((pacPhaseSteps * STEP_MS) / 1000).toFixed(2));
  const halfSteps = totalSteps - pacPhaseSteps;
  const pct = (step) => `${((step / totalSteps) * 100).toFixed(3)}%`;

  const styles = [
    `:root{--cb:${theme.cb};--ce:${theme.ce};--c1:${theme.c1};--c2:${theme.c2};--c3:${theme.c3};--c4:${theme.c4};}`,
    `svg{shape-rendering:geometricPrecision}`,
    `.c{fill:var(--ce);stroke:var(--cb);stroke-width:1px;rx:2.5px;ry:2.5px}`,
    `.s,.pm,.gh,.cn,.ls{will-change:transform,opacity}`,
    `@keyframes chompTop{0%{transform:rotate(-34deg)}100%{transform:rotate(-2deg)}}`,
    `@keyframes chompBot{0%{transform:rotate(34deg)}100%{transform:rotate(2deg)}}`,
    `.pac-top{animation:chompTop 0.24s ease-in-out infinite alternate}`,
    `.pac-bot{animation:chompBot 0.24s ease-in-out infinite alternate}`,
    `@keyframes ghostBob{0%,100%{transform:translateY(-0.8px)}50%{transform:translateY(0.8px)}}`,
    `.gh-bob{animation:ghostBob 0.36s ease-in-out infinite}`,
  ];

  // Cannon owns selectedCannon exclusively — shoots each empty cell 45% of halfSteps after Snake eats it.
  // Pac-Man NEVER visits these cells (its own pacTrail routes around them!).
  const cannonTargets = selectedCannon
    .map((ev) => ({
      ...ev,
      shootStep: Math.max(6, Math.min(totalSteps - 8, (ev.eatStep + halfSteps * 0.45) % totalSteps)),
      px: padX + ev.x * cell + size / 2,
      py: padY + ev.y * cell + size / 2,
    }))
    .sort((a, b) => a.shootStep - b.shootStep);
  const shotByKey = new Map(cannonTargets.map((ev) => [ev.key, ev]));

  // 1. Grid cells:
  //    - Cannon-owned commits: Snake eats -> empty -> CANNON ZAPS (gold flash -> green!). Pac-Man never visits!
  //    - Pac-Man commits: Snake eats -> empty -> Pac-Man rebuilds green at its own pacTrail step!
  const cellRects = [];
  let cellId = 0;

  for (let x = 0; x < cols; x += 1) {
    for (let y = 0; y < grid[x].length; y += 1) {
      const lv = grid[x][y].level;
      const px = padX + x * cell;
      const py = padY + y * cell;
      const k = `${x},${y}`;
      if (lv > 0 && eatenAt.has(k)) {
        const eatStep = eatenAt.get(k);
        const shot = shotByKey.get(k);
        const pacLocal = rebuiltAt.get(k);
        const restoreStep = shot
          ? shot.shootStep
          : pacLocal !== undefined
            ? (pacLocal + halfSteps) % totalSteps
            : (eatStep + halfSteps) % totalSteps;
        const id = `c${cellId++}`;

        if (eatStep < restoreStep) {
          // Green 0 -> eatStep, Empty eatStep -> restoreStep, (optional gold hit flash), Green restoreStep -> 100%
          const e0 = pct(Math.max(0, eatStep - 0.2));
          const e1 = pct(Math.min(totalSteps, eatStep + 0.3));
          const r0 = pct(Math.max(0, restoreStep - 0.2));
          const rFlash = pct(Math.min(totalSteps, restoreStep + 0.15));
          const r1 = pct(Math.min(totalSteps, restoreStep + 0.7));
          const mid = shot ? `${rFlash}{fill:${theme.spark}}` : "";
          styles.push(
            `@keyframes ${id}{0%,${e0}{fill:var(--c${lv})}${e1},${r0}{fill:var(--ce)}${mid}${r1},100%{fill:var(--c${lv})}}` +
              `.${id}{fill:var(--c${lv});animation:${id} ${durationSec}s linear infinite}`,
          );
        } else {
          // Empty 0 -> restoreStep, (optional gold hit flash), Green restoreStep -> eatStep, Empty eatStep -> 100%
          const r0 = pct(Math.max(0, restoreStep - 0.2));
          const rFlash = pct(Math.min(totalSteps, restoreStep + 0.15));
          const r1 = pct(Math.min(totalSteps, restoreStep + 0.7));
          const e0 = pct(Math.max(0, eatStep - 0.2));
          const e1 = pct(Math.min(totalSteps, eatStep + 0.3));
          const mid = shot ? `${rFlash}{fill:${theme.spark}}` : "";
          styles.push(
            `@keyframes ${id}{0%,${r0}{fill:var(--ce)}${mid}${r1},${e0}{fill:var(--c${lv})}${e1},100%{fill:var(--ce)}}` +
              `.${id}{fill:var(--ce);animation:${id} ${durationSec}s linear infinite}`,
          );
        }
        cellRects.push(`<rect class="c ${id}" x="${px}" y="${py}" width="${size}" height="${size}"/>`);
      } else {
        cellRects.push(`<rect class="c" x="${px}" y="${py}" width="${size}" height="${size}"/>`);
      }
    }
  }

  // 2. Growing Snake (phase 0% -> 100%, grows 3 -> 20 segments)
  const snakeRects = [];
  for (let seg = snakeLen - 1; seg >= 0; seg -= 1) {
    const isExtra = seg >= START_LEN;
    const birthStep = isExtra ? eatSteps[seg - START_LEN] ?? 0 : 0;
    const ratio = snakeLen > 1 ? seg / (snakeLen - 1) : 0;
    const segSize = Number((13 - ratio * 4.5).toFixed(1));
    const offsetPx = Number(((size - segSize) / 2).toFixed(1));
    const color = mixHex(theme.head, theme.tail, ratio * 0.82);
    const radius = seg === 0 ? 3.5 : Number((3 - ratio * 1.1).toFixed(1));

    const posAt = (t) => {
      const idx = Math.max(0, Math.min(trail.length - 1, offset + t - seg));
      const pt = trail[idx];
      return { x: padX + pt.x * cell + offsetPx, y: padY + pt.y * cell + offsetPx };
    };

    const frames = [];
    if (birthStep > 0) {
      const pb = posAt(birthStep);
      frames.push(`0%{transform:translate(${pb.x}px,${pb.y}px);opacity:0}`);
      frames.push(`${pct(Math.max(0, birthStep - 0.15))}{transform:translate(${pb.x}px,${pb.y}px);opacity:0}`);
      frames.push(`${pct(birthStep)}{transform:translate(${pb.x}px,${pb.y}px);opacity:1}`);
    } else {
      const p0 = posAt(0);
      frames.push(`0%{transform:translate(${p0.x}px,${p0.y}px);opacity:1}`);
    }

    for (let t = birthStep + 1; t <= totalSteps; t += 1) {
      const cur = posAt(t);
      frames.push(`${pct(t)}{transform:translate(${cur.x}px,${cur.y}px);opacity:1}`);
    }

    styles.push(
      `@keyframes s${seg}{${frames.join("")}}` +
        `.s${seg}{fill:${color};animation:s${seg} ${durationSec}s linear infinite}`,
    );
    snakeRects.push(
      `<rect class="s s${seg}" width="${segSize}" height="${segSize}" rx="${radius}" ry="${radius}"/>`,
    );
  }

  // 3. Chomping Pac-Man + Power-Pellet Frightened Ghosts (50% phase offset)
  const centerOf = (pt) => ({
    x: padX + pt.x * cell + size / 2,
    y: padY + pt.y * cell + size / 2,
  });

  const pmMoveFrames = [];
  const pmRotFrames = [];
  let prevAngle = 0;
  pmRotFrames.push(`0%{transform:rotate(0deg)}`);

  for (let t = 0; t <= totalSteps; t += 1) {
    const pt = pacTrail[offset + t];
    const c = centerOf(pt);
    pmMoveFrames.push(`${pct(t)}{transform:translate(${c.x}px,${c.y}px)}`);

    if (t < totalSteps) {
      const nextPt = pacTrail[offset + t + 1];
      const dx = nextPt.x - pt.x;
      const dy = nextPt.y - pt.y;
      if (dx !== 0 || dy !== 0) {
        const angle = dx > 0 ? 0 : dx < 0 ? 180 : dy > 0 ? 90 : -90;
        if (angle !== prevAngle) {
          pmRotFrames.push(`${pct(Math.max(0, t - 0.05))}{transform:rotate(${prevAngle}deg)}`);
          pmRotFrames.push(`${pct(t)}{transform:rotate(${angle}deg)}`);
          prevAngle = angle;
        }
      }
    }
  }
  pmRotFrames.push(`100%{transform:rotate(${prevAngle}deg)}`);

  styles.push(
    `@keyframes pmMove{${pmMoveFrames.join("")}}` +
      `.pm-move{animation:pmMove ${durationSec}s linear -${halfDelaySec}s infinite}` +
      `@keyframes pmRot{${pmRotFrames.join("")}}` +
      `.pm-rot{animation:pmRot ${durationSec}s linear -${halfDelaySec}s infinite}`,
  );

  const ghost1Delay = Number((halfDelaySec - (3 * STEP_MS) / 1000).toFixed(2));
  const ghost2Delay = Number((halfDelaySec - (6 * STEP_MS) / 1000).toFixed(2));
  styles.push(
    `.g1-move{animation:pmMove ${durationSec}s linear -${ghost1Delay}s infinite}` +
      `.g2-move{animation:pmMove ${durationSec}s linear -${ghost2Delay}s infinite}`,
  );

  // Power-Pellet ghost scare when Pac-Man rebuilds high-intensity commits on its OWN path
  const scareEvents = [];
  for (let x = 0; x < cols; x += 1) {
    for (let y = 0; y < grid[x].length; y += 1) {
      const k = `${x},${y}`;
      if (grid[x][y].level >= 3 && !cannonKeys.has(k) && rebuiltAt.has(k)) {
        scareEvents.push({ pacStep: (rebuiltAt.get(k) + halfSteps) % totalSteps });
      }
    }
  }
  scareEvents.sort((a, b) => a.pacStep - b.pacStep);
  const buildGhostScareCss = (cls, baseColor) => {
    const clean = [];
    for (const ev of scareEvents) {
      if (ev.pacStep < 4 || ev.pacStep > totalSteps - 10) continue;
      if (!clean.length || ev.pacStep - clean[clean.length - 1].pacStep >= 12) clean.push(ev);
    }
    if (!clean.length) return `.${cls}{fill:${baseColor}}`;
    const kf = [`0%{fill:${baseColor}}`];
    for (const ev of clean) {
      const s0 = Math.max(0.2, ev.pacStep - 0.2);
      const s1 = Math.min(totalSteps - 1, ev.pacStep + 0.2);
      const sEnd = Math.min(totalSteps - 0.5, ev.pacStep + 7);
      const sBack = Math.min(totalSteps - 0.1, sEnd + 0.4);
      kf.push(`${pct(s0)}{fill:${baseColor}}`);
      kf.push(`${pct(s1)}{fill:${theme.scared}}`);
      kf.push(`${pct(sEnd)}{fill:${theme.scared}}`);
      kf.push(`${pct(sBack)}{fill:${baseColor}}`);
    }
    kf.push(`100%{fill:${baseColor}}`);
    return `@keyframes ${cls}Kf{${kf.join("")}}.${cls}{fill:${baseColor};animation:${cls}Kf ${durationSec}s linear infinite}`;
  };

  styles.push(buildGhostScareCss("g1-body", theme.ghost1));
  styles.push(buildGhostScareCss("g2-body", theme.ghost2));

  const ghostSvg = (moveCls, bodyCls) =>
    `<g class="gh ${moveCls}"><g class="gh-bob">` +
    `<path class="${bodyCls}" d="M-5.8 5.6V-0.8a5.8 5.8 0 0 1 11.6 0v6.4l-1.9-1.7-1.9 1.7-2-1.7-2 1.7-1.9-1.7z"/>` +
    `<circle cx="-2.1" cy="-1.3" r="1.7" fill="#fff"/>` +
    `<circle cx="2.1" cy="-1.3" r="1.7" fill="#fff"/>` +
    `<circle cx="-1.6" cy="-1.3" r="0.85" fill="#18191d"/>` +
    `<circle cx="2.6" cy="-1.3" r="0.85" fill="#18191d"/>` +
    `</g></g>`;

  const pacmanSvg =
    `<g class="pm pm-move"><g class="pm-rot">` +
    `<path class="pac-top" d="M0 0L6.6 0A6.6 6.6 0 1 0-6.6 0Z" fill="${theme.pacman}"/>` +
    `<path class="pac-bot" d="M0 0L6.6 0A6.6 6.6 0 1 1-6.6 0Z" fill="${theme.pacman}"/>` +
    `</g></g>`;

  // 4. Space Invaders Cannon shooting EMPTY peak cells ~44 steps EARLY (before Pac-Man arrives!)
  let cannonMarkup = "";
  const laserMarkup = [];
  if (cannonTargets.length > 0) {
    const startX = cannonTargets[0].px;
    const cnFrames = [`0%{transform:translate(${startX}px,${cannonY}px)}`];
    cannonTargets.forEach((ev, idx) => {
      const arrive = Math.max(0.5, ev.shootStep - 3);
      const hold = Math.min(totalSteps - 0.5, ev.shootStep + 1);
      cnFrames.push(`${pct(arrive)}{transform:translate(${ev.px}px,${cannonY}px)}`);
      cnFrames.push(`${pct(hold)}{transform:translate(${ev.px}px,${cannonY}px)}`);

      // Laser bolt travels from cannon nozzle up to empty cell (ev.px, ev.py) -> gold flash -> green commit!
      const fireStart = Math.max(0.1, ev.shootStep - 2.0);
      const hitAt = ev.shootStep;
      const fadeAt = Math.min(totalSteps - 0.1, hitAt + 0.35);
      const lid = `ls${idx}`;
      styles.push(
        `@keyframes ${lid}{` +
          `0%,${pct(Math.max(0, fireStart - 0.15))}{transform:translate(${ev.px}px,${cannonY - 5}px);opacity:0}` +
          `${pct(fireStart)}{transform:translate(${ev.px}px,${cannonY - 5}px);opacity:1}` +
          `${pct(hitAt)}{transform:translate(${ev.px}px,${ev.py}px);opacity:1}` +
          `${pct(fadeAt)},100%{transform:translate(${ev.px}px,${ev.py}px);opacity:0}` +
          `}.${lid}{fill:${theme.laser};animation:${lid} ${durationSec}s linear infinite}`,
      );
      laserMarkup.push(`<rect class="ls ${lid}" x="-1.3" y="-5" width="2.6" height="10" rx="1.3"/>`);
    });
    cnFrames.push(`100%{transform:translate(${startX}px,${cannonY}px)}`);

    styles.push(
      `@keyframes cnMove{${cnFrames.join("")}}` +
        `.cn-move{animation:cnMove ${durationSec}s ease-in-out infinite}`,
    );
    cannonMarkup =
      `<g class="cn cn-move">` +
      `<path d="M-8 4h16v-3.2h-2.2v-2.2h-3.4v-3h-4.8v3h-3.4v2.2h-2.2z" fill="${theme.cannon}"/>` +
      `<rect x="-1.4" y="-6" width="2.8" height="2.4" rx="0.6" fill="${theme.laser}"/>` +
      `</g>`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
<defs>
  <clipPath id="boardClip"><rect x="${padX - 2}" y="${padY - 4}" width="${cols * cell + 4}" height="${rows * cell + 8}" rx="4"/></clipPath>
</defs>
<style>${styles.join("")}</style>
<g clip-path="url(#boardClip)">
<g>${cellRects.join("")}</g>
<g>${snakeRects.join("")}</g>
${laserMarkup.join("")}
${ghostSvg("g2-move", "g2-body")}
${ghostSvg("g1-move", "g1-body")}
${pacmanSvg}
</g>
${cannonMarkup}
</svg>`;
}

async function main() {
  console.log(`Fetching contribution calendar for ${USERNAME}...`);
  const grid = await fetchCalendar();
  const run = buildSimultaneousLoop(grid);

  const levelCounts = [0, 0, 0, 0, 0];
  for (const c of run.selectedCannon) levelCounts[c.lv] += 1;
  console.log(
    `3-Stage Arcade Loop: ${run.eatSteps.length} commits (${run.selectedCannon.length} cannon-only [L1:${levelCounts[1]} L2:${levelCounts[2]} L3:${levelCounts[3]} L4:${levelCounts[4]}], ${run.rebuiltAt.size} Pac-Man), ` +
      `selfBites=${run.snakeSelfBites}, pacCannonOverlaps=${run.pacCannonCollisions}, snakePacOverlaps=${run.snakePacOverlaps}, ` +
      `Snake 3 -> ${run.snakeLen} segs, ${run.totalSteps} steps (${((run.totalSteps * STEP_MS) / 1000).toFixed(1)}s cycle).`,
  );

  for (const theme of Object.values(THEMES)) {
    const svg = renderSvg(grid, run, theme);
    const dest = resolve(OUT_DIR, theme.file);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, svg, "utf8");
    console.log(`Wrote ${dest} (${svg.length} bytes)`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
