import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const USERNAME = process.env.GITHUB_USER_NAME || process.env.GITHUB_REPOSITORY_OWNER || "kylesantos0411";
const TOKEN = process.env.GITHUB_TOKEN || "";
const OUT_DIR = process.env.SNAKE_OUT_DIR || "dist";
const START_LEN = 3;
const MAX_LEN = 20;
const STEP_MS = 145;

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
      "User-Agent": "growing-contribution-snake",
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

function bfsToNearest(start, targets, blocked, cols, rows) {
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
    const k = key(cur.x, cur.y);
    if (targets.has(k) && (cur.x !== start.x || cur.y !== start.y)) {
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

function buildSeamlessLoop(grid) {
  const cols = grid.length;
  const rows = 7;
  const key = (x, y) => `${x},${y}`;
  const allTargets = new Set();

  for (let x = 0; x < cols; x += 1) {
    for (let y = 0; y < grid[x].length; y += 1) {
      if (grid[x][y].level > 0) allTargets.add(key(x, y));
    }
  }

  // Initial 3-segment pose at t = 0: tail at (0,0), mid at (1,0), head at (2,0)
  // Pre-seed trail indices 0, 1, 2 so t=0 has seg0=(2,0), seg1=(1,0), seg2=(0,0)
  const trail = [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 2, y: 0 },
  ];
  const startOffset = 2; // step t corresponds to trail[startOffset + t]

  const toEat = new Set(allTargets);
  const eatenAt = new Map();
  const eatSteps = [];
  let currentLen = START_LEN;

  // Check if initial head (2,0) is already a contribution cell
  if (toEat.has(key(2, 0))) {
    toEat.delete(key(2, 0));
    eatenAt.set(key(2, 0), 0);
    eatSteps.push(0);
    currentLen = Math.min(MAX_LEN, currentLen + 1);
  }

  // PHASE 1: Eat every contribution cell and grow longer (+1 segment per eat up to MAX_LEN)
  while (toEat.size > 0) {
    const head = trail[trail.length - 1];
    const blocked = new Set();
    const bodyCount = Math.min(currentLen - 1, trail.length - 1);
    for (let i = 1; i < bodyCount; i += 1) {
      const seg = trail[trail.length - 1 - i];
      blocked.add(key(seg.x, seg.y));
    }

    let path = bfsToNearest(head, toEat, blocked, cols, rows);
    if (!path) path = bfsToNearest(head, toEat, new Set(), cols, rows);
    if (!path || !path.length) break;

    for (const step of path) {
      trail.push(step);
      const t = trail.length - 1 - startOffset;
      const sk = key(step.x, step.y);
      if (toEat.has(sk)) {
        toEat.delete(sk);
        eatenAt.set(sk, t);
        eatSteps.push(t);
        currentLen = Math.min(MAX_LEN, currentLen + 1);
      }
    }
  }

  const peakLen = currentLen;

  // PHASE 2: Glide smoothly across all eaten cells to rebuild/re-plant every commit one by one
  // As commits are rebuilt, the snake sheds its extra segments back down from peakLen -> START_LEN
  const toPlant = new Set(eatenAt.keys());
  const plantedAt = new Map();
  const plantSteps = [];

  // If currently standing on a cell to plant, step off 1 cell first so rebuilding visibly starts moving
  const headAfterEat = trail[trail.length - 1];
  if (toPlant.has(key(headAfterEat.x, headAfterEat.y))) {
    const stepOff =
      headAfterEat.x > 0
        ? { x: headAfterEat.x - 1, y: headAfterEat.y }
        : { x: headAfterEat.x + 1, y: headAfterEat.y };
    trail.push(stepOff);
  }

  while (toPlant.size > 0) {
    const head = trail[trail.length - 1];
    const blocked = new Set();
    const plantedRatio = plantSteps.length / Math.max(1, eatenAt.size);
    const liveLen = Math.max(START_LEN, Math.round(peakLen - plantedRatio * (peakLen - START_LEN)));
    const bodyCount = Math.min(liveLen - 1, trail.length - 1);
    for (let i = 1; i < bodyCount; i += 1) {
      const seg = trail[trail.length - 1 - i];
      blocked.add(key(seg.x, seg.y));
    }

    let path = bfsToNearest(head, toPlant, blocked, cols, rows);
    if (!path) path = bfsToNearest(head, toPlant, new Set(), cols, rows);
    if (!path || !path.length) break;

    for (const step of path) {
      trail.push(step);
      const t = trail.length - 1 - startOffset;
      const sk = key(step.x, step.y);
      if (toPlant.has(sk)) {
        toPlant.delete(sk);
        plantedAt.set(sk, t);
        plantSteps.push(t);
      }
    }
  }

  // PHASE 3: Return smoothly to exact start pose: (0,0) -> (1,0) -> (2,0)
  // so 100% matches 0% pixel-for-pixel with zero reset or jump!
  const endHead = trail[trail.length - 1];
  if (endHead.x !== 0 || endHead.y !== 0) {
    const homePath = bfsToNearest(endHead, new Set(["0,0"]), new Set(), cols, rows);
    if (homePath) {
      for (const step of homePath) trail.push(step);
    }
  }
  trail.push({ x: 1, y: 0 });
  trail.push({ x: 2, y: 0 });

  const totalSteps = trail.length - 1 - startOffset;
  return {
    trail,
    startOffset,
    totalSteps,
    eatenAt,
    plantedAt,
    eatSteps,
    plantSteps,
    peakLen,
    cols,
    rows,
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
  const { trail, startOffset, totalSteps, eatenAt, plantedAt, eatSteps, plantSteps, peakLen, cols, rows } = run;
  const cell = 16;
  const size = 12;
  const padX = 16;
  const padY = 16;
  const width = padX * 2 + cols * cell;
  const height = padY * 2 + rows * cell + 28;
  const durationSec = Number(((totalSteps * STEP_MS) / 1000).toFixed(2));
  const pct = (step) => `${((step / totalSteps) * 100).toFixed(3)}%`;

  const styles = [
    `:root{--cb:${theme.cb};--ce:${theme.ce};--c1:${theme.c1};--c2:${theme.c2};--c3:${theme.c3};--c4:${theme.c4};}`,
    `svg{shape-rendering:geometricPrecision}`,
    `.c{fill:var(--ce);stroke:var(--cb);stroke-width:1px;rx:2.5px;ry:2.5px}`,
    `.s{will-change:transform,opacity}`,
  ];

  // Grid cells: start green -> smoothly eaten (empty) -> smoothly rebuilt back to green!
  const cellRects = [];
  let cellId = 0;
  for (let x = 0; x < cols; x += 1) {
    for (let y = 0; y < grid[x].length; y += 1) {
      const lv = grid[x][y].level;
      const px = padX + x * cell;
      const py = padY + y * cell;
      const k = `${x},${y}`;
      if (lv > 0 && eatenAt.has(k) && plantedAt.has(k)) {
        const eatStep = eatenAt.get(k);
        const plantStep = plantedAt.get(k);
        const id = `c${cellId++}`;
        const e0 = pct(Math.max(0, eatStep - 0.3));
        const e1 = pct(Math.min(totalSteps, eatStep + 0.4));
        const p0 = pct(Math.max(0, plantStep - 0.3));
        const p1 = pct(Math.min(totalSteps, plantStep + 0.6));
        styles.push(
          `@keyframes ${id}{0%,${e0}{fill:var(--c${lv})}${e1},${p0}{fill:var(--ce)}${p1},100%{fill:var(--c${lv})}}` +
            `.${id}{fill:var(--c${lv});animation:${id} ${durationSec}s linear infinite}`,
        );
        cellRects.push(`<rect class="c ${id}" x="${px}" y="${py}" width="${size}" height="${size}"/>`);
      } else {
        cellRects.push(`<rect class="c" x="${px}" y="${py}" width="${size}" height="${size}"/>`);
      }
    }
  }

  // Growing & shedding snake segments (0 = head, 1..peakLen-1 = trailing segments)
  const extraCount = Math.max(0, peakLen - START_LEN);
  const snakeRects = [];

  for (let seg = peakLen - 1; seg >= 0; seg -= 1) {
    const isExtra = seg >= START_LEN;
    const birthStep = isExtra ? eatSteps[seg - START_LEN] ?? 0 : 0;
    // Shed extra segments from tail tip inward (peakLen-1 first -> START_LEN last) as commits are rebuilt
    let retireStep = totalSteps;
    if (isExtra && plantSteps.length > 0) {
      const shedRank = peakLen - 1 - seg; // 0 for longest tail tip, extraCount-1 for seg=START_LEN
      const plantIdx = Math.min(
        plantSteps.length - 1,
        Math.floor(((shedRank + 1) / (extraCount + 1)) * plantSteps.length),
      );
      retireStep = plantSteps[plantIdx];
    }

    const ratio = peakLen > 1 ? seg / (peakLen - 1) : 0;
    const segSize = Number((13 - ratio * 4.5).toFixed(1));
    const offset = Number(((size - segSize) / 2).toFixed(1));
    const color = mixHex(theme.head, theme.tail, ratio * 0.82);
    const radius = seg === 0 ? 3.5 : Number((3 - ratio * 1.1).toFixed(1));

    const posAt = (t) => {
      const idx = Math.max(0, startOffset + t - seg);
      const pt = trail[idx];
      return { x: padX + pt.x * cell + offset, y: padY + pt.y * cell + offset };
    };

    const frames = [];
    if (!isExtra) {
      // Core 3 segments stay visible for the entire seamless 0% -> 100% loop
      for (let t = 0; t <= totalSteps; t += 1) {
        const cur = posAt(t);
        frames.push(`${pct(t)}{transform:translate(${cur.x}px,${cur.y}px);opacity:1}`);
      }
    } else {
      // Extra segment: hidden before birthStep -> visible & following trail -> smoothly sheds at retireStep
      const pb = posAt(birthStep);
      frames.push(`0%{transform:translate(${pb.x}px,${pb.y}px);opacity:0}`);
      frames.push(`${pct(Math.max(0, birthStep - 0.2))}{transform:translate(${pb.x}px,${pb.y}px);opacity:0}`);
      frames.push(`${pct(birthStep)}{transform:translate(${pb.x}px,${pb.y}px);opacity:1}`);

      for (let t = birthStep + 1; t <= retireStep; t += 1) {
        const cur = posAt(t);
        frames.push(`${pct(t)}{transform:translate(${cur.x}px,${cur.y}px);opacity:1}`);
      }

      const pr = posAt(retireStep);
      frames.push(`${pct(Math.min(totalSteps, retireStep + 0.5))}{transform:translate(${pr.x}px,${pr.y}px);opacity:0}`);
      frames.push(`100%{transform:translate(${pr.x}px,${pr.y}px);opacity:0}`);
    }

    styles.push(
      `@keyframes s${seg}{${frames.join("")}}` +
        `.s${seg}{fill:${color};animation:s${seg} ${durationSec}s linear infinite}`,
    );
    snakeRects.push(
      `<rect class="s s${seg}" width="${segSize}" height="${segSize}" rx="${radius}" ry="${radius}"/>`,
    );
  }

  // Bottom progress bar: fills smoothly as commits are eaten, then smoothly returns as commits are rebuilt!
  const barY = padY + rows * cell + 12;
  const barW = cols * cell;
  const barFrames = ["0%{transform:scaleX(0)}"];
  const totalEats = Math.max(1, eatSteps.length);
  eatSteps.forEach((step, idx) => {
    barFrames.push(`${pct(step)}{transform:scaleX(${((idx + 1) / totalEats).toFixed(4)})}`);
  });
  const totalPlants = Math.max(1, plantSteps.length);
  plantSteps.forEach((step, idx) => {
    const remainingRatio = Math.max(0, 1 - (idx + 1) / totalPlants);
    barFrames.push(`${pct(step)}{transform:scaleX(${remainingRatio.toFixed(4)})}`);
  });
  barFrames.push("100%{transform:scaleX(0)}");

  styles.push(
    `@keyframes bar{${barFrames.join("")}}` +
      `.bar-bg{fill:var(--ce)}.bar-fg{fill:${theme.head};transform-box:fill-box;transform-origin:left center;animation:bar ${durationSec}s linear infinite}`,
  );

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
<style>${styles.join("")}</style>
<g>${cellRects.join("")}</g>
<g>${snakeRects.join("")}</g>
<rect class="bar-bg" x="${padX}" y="${barY}" width="${barW}" height="6" rx="3"/>
<rect class="bar-fg" x="${padX}" y="${barY}" width="${barW}" height="6" rx="3"/>
</svg>`;
}

async function main() {
  console.log(`Fetching contribution calendar for ${USERNAME}...`);
  const grid = await fetchCalendar();
  const run = buildSeamlessLoop(grid);

  // Verify seamless loop seam: t=0 pose equals t=totalSteps pose for all 3 core segments
  for (let seg = 0; seg < START_LEN; seg += 1) {
    const a = run.trail[run.startOffset - seg];
    const b = run.trail[run.startOffset + run.totalSteps - seg];
    if (a.x !== b.x || a.y !== b.y) {
      throw new Error(`Loop seam mismatch on seg ${seg}: start=(${a.x},${a.y}) end=(${b.x},${b.y})`);
    }
  }

  console.log(
    `Seamless eat+rebuild loop: ate ${run.eatSteps.length} (3 -> ${run.peakLen} segs), rebuilt ${run.plantSteps.length} (${run.peakLen} -> 3 segs), ${run.totalSteps} total steps.`,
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
