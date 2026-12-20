import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const USERNAME = process.env.GITHUB_USER_NAME || process.env.GITHUB_REPOSITORY_OWNER || "kylesantos0411";
const TOKEN = process.env.GITHUB_TOKEN || "";
const OUT_DIR = process.env.SNAKE_OUT_DIR || "dist";
const START_LEN = 3;
const MAX_LEN = 24;
const STEP_MS = 165;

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

// BFS shortest path from start to nearest target while avoiding current snake body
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

function buildGrowingSnakeRun(grid) {
  const cols = grid.length;
  const rows = 7;
  const key = (x, y) => `${x},${y}`;
  const remaining = new Set();

  for (let x = 0; x < cols; x += 1) {
    for (let y = 0; y < grid[x].length; y += 1) {
      if (grid[x][y].level > 0) remaining.add(key(x, y));
    }
  }

  // Start at top-left (0, 0) with initial length START_LEN
  const trail = [{ x: 0, y: 0 }];
  const eatenAt = new Map(); // "x,y" -> step index
  const eatSteps = [];
  let currentLen = START_LEN;

  if (remaining.has(key(0, 0))) {
    remaining.delete(key(0, 0));
    eatenAt.set(key(0, 0), 0);
    eatSteps.push(0);
    currentLen = Math.min(MAX_LEN, currentLen + 1);
  }

  while (remaining.size > 0) {
    const head = trail[trail.length - 1];
    // Body cells currently occupied (excluding tail tip which will move away)
    const blocked = new Set();
    const bodyCount = Math.min(currentLen - 1, trail.length - 1);
    for (let i = 1; i < bodyCount; i += 1) {
      const seg = trail[trail.length - 1 - i];
      blocked.add(key(seg.x, seg.y));
    }

    // Try avoiding body first; if completely boxed in, allow crossing body to never stall
    let segmentPath = bfsToNearest(head, remaining, blocked, cols, rows);
    if (!segmentPath) {
      segmentPath = bfsToNearest(head, remaining, new Set(), cols, rows);
    }
    if (!segmentPath || segmentPath.length === 0) break;

    for (const step of segmentPath) {
      trail.push(step);
      const t = trail.length - 1;
      const sk = key(step.x, step.y);
      if (remaining.has(sk)) {
        remaining.delete(sk);
        eatenAt.set(sk, t);
        eatSteps.push(t);
        currentLen = Math.min(MAX_LEN, currentLen + 1);
      }
    }
  }

  // Add a short victory glide so the fully grown snake stays visible before looping
  const last = trail[trail.length - 1];
  for (let i = 1; i <= 6; i += 1) {
    const nx = Math.min(cols - 1, Math.max(0, last.x + (last.x < cols - 6 ? i : -i)));
    trail.push({ x: nx, y: last.y });
  }

  return { trail, eatenAt, eatSteps, finalLen: currentLen, cols, rows };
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
  const { trail, eatenAt, eatSteps, finalLen, cols, rows } = run;
  const cell = 16;
  const size = 12;
  const padX = 16;
  const padY = 16;
  const width = padX * 2 + cols * cell;
  const height = padY * 2 + rows * cell + 28;
  const totalSteps = Math.max(1, trail.length - 1);
  const durationSec = Number(((totalSteps * STEP_MS) / 1000).toFixed(2));
  const pct = (step) => `${((step / totalSteps) * 100).toFixed(3)}%`;

  const styles = [
    `:root{--cb:${theme.cb};--ce:${theme.ce};--c1:${theme.c1};--c2:${theme.c2};--c3:${theme.c3};--c4:${theme.c4};}`,
    `svg{shape-rendering:geometricPrecision}`,
    `.c{fill:var(--ce);stroke:var(--cb);stroke-width:1px;rx:2.5px;ry:2.5px}`,
    `.s{will-change:transform,opacity}`,
  ];

  // Grid cells + exact eat keyframes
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
        const id = `c${cellId++}`;
        const pBefore = pct(Math.max(0, eatStep - 0.15));
        const pAt = pct(Math.min(totalSteps, eatStep + 0.05));
        styles.push(
          `@keyframes ${id}{0%,${pBefore}{fill:var(--c${lv})}${pAt},100%{fill:var(--ce)}}` +
            `.${id}{fill:var(--c${lv});animation:${id} ${durationSec}s linear infinite}`,
        );
        cellRects.push(`<rect class="c ${id}" x="${px}" y="${py}" width="${size}" height="${size}"/>`);
      } else {
        cellRects.push(`<rect class="c" x="${px}" y="${py}" width="${size}" height="${size}"/>`);
      }
    }
  }

  // Growing snake segments (0 = head, 1..finalLen-1 = body segments that unlock on each eat!)
  const snakeRects = [];
  for (let seg = finalLen - 1; seg >= 0; seg -= 1) {
    const birthStep = seg < START_LEN ? 0 : eatSteps[seg - START_LEN] ?? 0;
    const ratio = finalLen > 1 ? seg / (finalLen - 1) : 0;
    const segSize = Number((13 - ratio * 4.6).toFixed(1));
    const offset = Number(((size - segSize) / 2).toFixed(1));
    const color = mixHex(theme.head, theme.tail, ratio * 0.85);
    const radius = seg === 0 ? 3.5 : Number((3 - ratio * 1.1).toFixed(1));

    const frames = [];
    const posAt = (t) => {
      const idx = Math.max(0, t - seg);
      const pt = trail[idx];
      return { x: padX + pt.x * cell + offset, y: padY + pt.y * cell + offset };
    };

    if (birthStep > 0) {
      const p0 = posAt(birthStep);
      frames.push(`0%{transform:translate(${p0.x}px,${p0.y}px);opacity:0}`);
      frames.push(`${pct(Math.max(0, birthStep - 0.1))}{transform:translate(${p0.x}px,${p0.y}px);opacity:0}`);
      frames.push(`${pct(birthStep)}{transform:translate(${p0.x}px,${p0.y}px);opacity:1}`);
    } else {
      const p0 = posAt(0);
      frames.push(`0%{transform:translate(${p0.x}px,${p0.y}px);opacity:1}`);
    }

    let prev = posAt(birthStep);
    for (let t = birthStep + 1; t <= totalSteps; t += 1) {
      const cur = posAt(t);
      if (cur.x !== prev.x || cur.y !== prev.y || t === totalSteps) {
        frames.push(`${pct(t)}{transform:translate(${cur.x}px,${cur.y}px);opacity:1}`);
        prev = cur;
      }
    }

    styles.push(
      `@keyframes s${seg}{${frames.join("")}}` +
        `.s${seg}{fill:${color};animation:s${seg} ${durationSec}s linear infinite}`,
    );
    snakeRects.push(
      `<rect class="s s${seg}" width="${segSize}" height="${segSize}" rx="${radius}" ry="${radius}"/>`,
    );
  }

  // Bottom progress bar synced to eaten contributions
  const barY = padY + rows * cell + 12;
  const barW = cols * cell;
  const barFrames = ["0%{transform:scaleX(0)}"];
  const totalEats = Math.max(1, eatSteps.length);
  eatSteps.forEach((step, idx) => {
    const scale = ((idx + 1) / totalEats).toFixed(4);
    barFrames.push(`${pct(step)}{transform:scaleX(${scale})}`);
  });
  barFrames.push("100%{transform:scaleX(1)}");
  styles.push(
    `@keyframes bar{${barFrames.join("")}}` +
      `.bar-bg{fill:var(--ce)}.bar-fg{fill:${theme.c2};transform-box:fill-box;transform-origin:left center;animation:bar ${durationSec}s linear infinite}`,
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
  const run = buildGrowingSnakeRun(grid);
  console.log(
    `Computed growing snake: ${run.eatSteps.length} contributions eaten, grew from ${START_LEN} -> ${run.finalLen} segments over ${run.trail.length} steps.`,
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
