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
    pacman: "#f5b800",
    ghost1: "#ef4444",
    ghost2: "#06b6d4",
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
      "User-Agent": "snake-pacman-contribution-relay",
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

function buildRelay(grid) {
  const cols = grid.length;
  const rows = 7;
  const key = (x, y) => `${x},${y}`;
  const allTargets = new Set();

  for (let x = 0; x < cols; x += 1) {
    for (let y = 0; y < grid[x].length; y += 1) {
      if (grid[x][y].level > 0) allTargets.add(key(x, y));
    }
  }

  // =========================================================================
  // ACT 1: SNAKE enters from off-left (-1, 0), eats every green cell & grows (3 -> MAX_LEN),
  // then slithers completely off the right edge so the full tail clears the board!
  // =========================================================================
  const snakeTrail = [
    { x: -3, y: 0 },
    { x: -2, y: 0 },
    { x: -1, y: 0 },
  ];
  const snakeOffset = 2; // snakeStep 0 -> head at (-1, 0), seg1 at (-2, 0), seg2 at (-3, 0)
  const toEat = new Set(allTargets);
  const eatenAt = new Map();
  const eatSteps = [];
  let snakeLen = START_LEN;

  // Step onto (0, 0)
  snakeTrail.push({ x: 0, y: 0 });
  if (toEat.has("0,0")) {
    toEat.delete("0,0");
    eatenAt.set("0,0", 1);
    eatSteps.push(1);
    snakeLen = Math.min(MAX_LEN, snakeLen + 1);
  }

  while (toEat.size > 0) {
    const head = snakeTrail[snakeTrail.length - 1];
    const blocked = new Set();
    const bodyCount = Math.min(snakeLen - 1, snakeTrail.length - 1);
    for (let i = 1; i < bodyCount; i += 1) {
      const seg = snakeTrail[snakeTrail.length - 1 - i];
      if (seg.x >= 0 && seg.x < cols) blocked.add(key(seg.x, seg.y));
    }

    let path = bfsToNearest(head, toEat, blocked, cols, rows);
    if (!path) path = bfsToNearest(head, toEat, new Set(), cols, rows);
    if (!path || !path.length) break;

    for (const step of path) {
      snakeTrail.push(step);
      const t = snakeTrail.length - 1 - snakeOffset;
      const sk = key(step.x, step.y);
      if (toEat.has(sk)) {
        toEat.delete(sk);
        eatenAt.set(sk, t);
        eatSteps.push(t);
        snakeLen = Math.min(MAX_LEN, snakeLen + 1);
      }
    }
  }

  // Exit smoothly off the right edge; Pac-Man enters the VERY INSTANT Snake's head exits x = cols!
  const lastSnake = snakeTrail[snakeTrail.length - 1];
  let snakeHeadExitStep = snakeTrail.length - 1 - snakeOffset;
  for (let x = lastSnake.x + 1; x <= cols + snakeLen + 1; x += 1) {
    snakeTrail.push({ x, y: lastSnake.y });
    if (x === cols) {
      snakeHeadExitStep = snakeTrail.length - 1 - snakeOffset;
    }
  }
  const snakeEndStep = snakeTrail.length - 1 - snakeOffset;

  // =========================================================================
  // ACT 2: PAC-MAN + 2 GHOSTS (Blinky & Inky) enter IMMEDIATELY as Snake's head exits!
  // =========================================================================
  const pacStartStep = snakeHeadExitStep;
  const pacStartRow = lastSnake.y === 3 ? 4 : 3; // avoid colliding with Snake's exiting tail row
  const pacTrail = [{ x: cols, y: pacStartRow }];
  const toPlant = new Set(eatenAt.keys());
  const plantedAt = new Map();
  const plantSteps = [];

  // Enter board at (cols - 1, pacStartRow)
  pacTrail.push({ x: cols - 1, y: pacStartRow });
  const enterKey = key(cols - 1, pacStartRow);
  if (toPlant.has(enterKey)) {
    toPlant.delete(enterKey);
    const gt = pacStartStep + (pacTrail.length - 1);
    plantedAt.set(enterKey, gt);
    plantSteps.push(gt);
  }

  while (toPlant.size > 0) {
    const cur = pacTrail[pacTrail.length - 1];
    const path = bfsToNearest(cur, toPlant, new Set(), cols, rows);
    if (!path || !path.length) break;
    for (const step of path) {
      pacTrail.push(step);
      const sk = key(step.x, step.y);
      if (toPlant.has(sk)) {
        toPlant.delete(sk);
        const gt = pacStartStep + (pacTrail.length - 1);
        plantedAt.set(sk, gt);
        plantSteps.push(gt);
      }
    }
  }

  // Exit straight off the left edge; loop wraps INSTANTLY back to Snake entering (0,0) as soon as Pac-Man clears!
  const lastPac = pacTrail[pacTrail.length - 1];
  for (let x = lastPac.x - 1; x >= -2; x -= 1) {
    pacTrail.push({ x, y: lastPac.y });
  }

  const totalSteps = Math.max(snakeEndStep, pacStartStep + (pacTrail.length - 1));
  return {
    cols,
    rows,
    totalSteps,
    snakeTrail,
    snakeOffset,
    snakeLen,
    snakeEndStep,
    eatenAt,
    eatSteps,
    pacStartStep,
    pacTrail,
    plantedAt,
    plantSteps,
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
  const {
    cols,
    rows,
    totalSteps,
    snakeTrail,
    snakeOffset,
    snakeLen,
    snakeEndStep,
    eatenAt,
    eatSteps,
    pacStartStep,
    pacTrail,
    plantedAt,
    plantSteps,
  } = run;

  const cell = 16;
  const size = 12;
  const padX = 16;
  const padY = 16;
  const boardH = padY * 2 + rows * cell;
  const width = padX * 2 + cols * cell;
  const height = boardH + 26;
  const durationSec = Number(((totalSteps * STEP_MS) / 1000).toFixed(2));
  const pct = (step) => `${((step / totalSteps) * 100).toFixed(3)}%`;

  const styles = [
    `:root{--cb:${theme.cb};--ce:${theme.ce};--c1:${theme.c1};--c2:${theme.c2};--c3:${theme.c3};--c4:${theme.c4};}`,
    `svg{shape-rendering:geometricPrecision}`,
    `.c{fill:var(--ce);stroke:var(--cb);stroke-width:1px;rx:2.5px;ry:2.5px}`,
    `.s,.pm,.gh{will-change:transform,opacity}`,
    `@keyframes chompTop{0%{transform:rotate(-34deg)}100%{transform:rotate(-2deg)}}`,
    `@keyframes chompBot{0%{transform:rotate(34deg)}100%{transform:rotate(2deg)}}`,
    `.pac-top{animation:chompTop 0.24s ease-in-out infinite alternate}`,
    `.pac-bot{animation:chompBot 0.24s ease-in-out infinite alternate}`,
    `@keyframes ghostBob{0%,100%{transform:translateY(-0.8px)}50%{transform:translateY(0.8px)}}`,
    `.gh-bob{animation:ghostBob 0.36s ease-in-out infinite}`,
  ];

  // 1. Grid cells: green -> eaten by Snake (empty) -> rebuilt by Pac-Man (green again!)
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
        const e0 = pct(Math.max(0, eatStep - 0.2));
        const e1 = pct(Math.min(totalSteps, eatStep + 0.3));
        const p0 = pct(Math.max(0, plantStep - 0.2));
        const p1 = pct(Math.min(totalSteps, plantStep + 0.4));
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

  // 2. Act 1 — Growing Snake (3 -> snakeLen segments, exits smoothly off right edge at full length!)
  const snakeRects = [];
  for (let seg = snakeLen - 1; seg >= 0; seg -= 1) {
    const isExtra = seg >= START_LEN;
    const birthStep = isExtra ? eatSteps[seg - START_LEN] ?? 0 : 0;
    const ratio = snakeLen > 1 ? seg / (snakeLen - 1) : 0;
    const segSize = Number((13 - ratio * 4.5).toFixed(1));
    const offset = Number(((size - segSize) / 2).toFixed(1));
    const color = mixHex(theme.head, theme.tail, ratio * 0.82);
    const radius = seg === 0 ? 3.5 : Number((3 - ratio * 1.1).toFixed(1));

    const posAt = (t) => {
      const idx = Math.max(0, Math.min(snakeTrail.length - 1, snakeOffset + t - seg));
      const pt = snakeTrail[idx];
      return { x: padX + pt.x * cell + offset, y: padY + pt.y * cell + offset };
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

    for (let t = birthStep + 1; t <= snakeEndStep; t += 1) {
      const cur = posAt(t);
      frames.push(`${pct(t)}{transform:translate(${cur.x}px,${cur.y}px);opacity:1}`);
    }

    const pEnd = posAt(snakeEndStep);
    frames.push(`${pct(Math.min(totalSteps, snakeEndStep + 0.3))}{transform:translate(${pEnd.x}px,${pEnd.y}px);opacity:0}`);
    frames.push(`100%{transform:translate(${pEnd.x}px,${pEnd.y}px);opacity:0}`);

    styles.push(
      `@keyframes s${seg}{${frames.join("")}}` +
        `.s${seg}{fill:${color};animation:s${seg} ${durationSec}s linear infinite}`,
    );
    snakeRects.push(
      `<rect class="s s${seg}" width="${segSize}" height="${segSize}" rx="${radius}" ry="${radius}"/>`,
    );
  }

  // 3. Act 2 — Chomping Pac-Man (entering from right, rebuilding commits, exiting off left)
  const pacCenter = (pt) => ({
    x: padX + pt.x * cell + size / 2,
    y: padY + pt.y * cell + size / 2,
  });

  const pacMoveFrames = [];
  const pacRotFrames = [];
  const pFirst = pacCenter(pacTrail[0]);
  pacMoveFrames.push(`0%{transform:translate(${pFirst.x}px,${pFirst.y}px);opacity:0}`);
  pacMoveFrames.push(`${pct(Math.max(0, pacStartStep - 0.2))}{transform:translate(${pFirst.x}px,${pFirst.y}px);opacity:0}`);

  let prevAngle = 180;
  pacRotFrames.push(`0%{transform:rotate(180deg)}`);
  pacRotFrames.push(`${pct(pacStartStep)}{transform:rotate(180deg)}`);

  for (let i = 0; i < pacTrail.length; i += 1) {
    const gt = pacStartStep + i;
    const c = pacCenter(pacTrail[i]);
    pacMoveFrames.push(`${pct(gt)}{transform:translate(${c.x}px,${c.y}px);opacity:1}`);

    if (i < pacTrail.length - 1) {
      const dx = pacTrail[i + 1].x - pacTrail[i].x;
      const dy = pacTrail[i + 1].y - pacTrail[i].y;
      const angle = dx > 0 ? 0 : dx < 0 ? 180 : dy > 0 ? 90 : -90;
      if (angle !== prevAngle) {
        pacRotFrames.push(`${pct(Math.max(pacStartStep, gt - 0.05))}{transform:rotate(${prevAngle}deg)}`);
        pacRotFrames.push(`${pct(gt)}{transform:rotate(${angle}deg)}`);
        prevAngle = angle;
      }
    }
  }
  const pacEndStep = pacStartStep + pacTrail.length - 1;
  const pLast = pacCenter(pacTrail[pacTrail.length - 1]);
  pacMoveFrames.push(`${pct(Math.min(totalSteps, pacEndStep + 0.3))}{transform:translate(${pLast.x}px,${pLast.y}px);opacity:0}`);
  pacMoveFrames.push(`100%{transform:translate(${pLast.x}px,${pLast.y}px);opacity:0}`);
  pacRotFrames.push(`100%{transform:rotate(${prevAngle}deg)}`);

  styles.push(
    `@keyframes pmMove{${pacMoveFrames.join("")}}` +
      `.pm-move{animation:pmMove ${durationSec}s linear infinite}` +
      `@keyframes pmRot{${pacRotFrames.join("")}}` +
      `.pm-rot{animation:pmRot ${durationSec}s linear infinite}`,
  );

  // 4. Two Retro Ghosts (Blinky & Inky) chasing 3 & 6 steps behind Pac-Man
  const ghostsConfig = [
    { id: "g1", lag: 3, color: theme.ghost1 },
    { id: "g2", lag: 6, color: theme.ghost2 },
  ];
  const ghostMarkup = [];

  for (const g of ghostsConfig) {
    const gFrames = [];
    const gStart = pacStartStep + g.lag;
    const gFirst = pacCenter(pacTrail[0]);
    gFrames.push(`0%{transform:translate(${gFirst.x}px,${gFirst.y}px);opacity:0}`);
    gFrames.push(`${pct(Math.max(0, gStart - 0.2))}{transform:translate(${gFirst.x}px,${gFirst.y}px);opacity:0}`);

    let gLastPt = gFirst;
    let gLastStep = gStart;
    for (let i = 0; i < pacTrail.length; i += 1) {
      const gt = pacStartStep + i + g.lag;
      if (gt > totalSteps - 1) break;
      const c = pacCenter(pacTrail[i]);
      gFrames.push(`${pct(gt)}{transform:translate(${c.x}px,${c.y}px);opacity:1}`);
      gLastPt = c;
      gLastStep = gt;
    }
    gFrames.push(`${pct(Math.min(totalSteps, gLastStep + 0.3))}{transform:translate(${gLastPt.x}px,${gLastPt.y}px);opacity:0}`);
    gFrames.push(`100%{transform:translate(${gLastPt.x}px,${gLastPt.y}px);opacity:0}`);

    styles.push(
      `@keyframes ${g.id}Move{${gFrames.join("")}}` +
        `.${g.id}-move{animation:${g.id}Move ${durationSec}s linear infinite}`,
    );

    ghostMarkup.push(
      `<g class="gh ${g.id}-move"><g class="gh-bob">` +
        `<path d="M-5.8 5.6V-0.8a5.8 5.8 0 0 1 11.6 0v6.4l-1.9-1.7-1.9 1.7-2-1.7-2 1.7-1.9-1.7z" fill="${g.color}"/>` +
        `<circle cx="-2.1" cy="-1.3" r="1.7" fill="#fff"/>` +
        `<circle cx="2.1" cy="-1.3" r="1.7" fill="#fff"/>` +
        `<circle cx="-2.6" cy="-1.3" r="0.85" fill="#18191d"/>` +
        `<circle cx="1.6" cy="-1.3" r="0.85" fill="#18191d"/>` +
        `</g></g>`,
    );
  }

  // 5. Bottom Relay Progress Bar (Orange fills as Snake eats, Gold drains smoothly as Pac-Man rebuilds)
  const barY = boardH + 8;
  const barW = cols * cell;
  const barFrames = [`0%{transform:scaleX(0);fill:${theme.head}}`];
  const totalEats = Math.max(1, eatSteps.length);
  eatSteps.forEach((step, idx) => {
    barFrames.push(`${pct(step)}{transform:scaleX(${((idx + 1) / totalEats).toFixed(4)});fill:${theme.head}}`);
  });
  barFrames.push(`${pct(pacStartStep)}{transform:scaleX(1);fill:${theme.pacman}}`);
  const totalPlants = Math.max(1, plantSteps.length);
  plantSteps.forEach((step, idx) => {
    const rem = Math.max(0, 1 - (idx + 1) / totalPlants);
    barFrames.push(`${pct(step)}{transform:scaleX(${rem.toFixed(4)});fill:${theme.pacman}}`);
  });
  barFrames.push(`100%{transform:scaleX(0);fill:${theme.head}}`);

  styles.push(
    `@keyframes bar{${barFrames.join("")}}` +
      `.bar-bg{fill:var(--ce)}.bar-fg{transform-box:fill-box;transform-origin:left center;animation:bar ${durationSec}s linear infinite}`,
  );

  // Clean Pac-Man two-jaw vector centered at (0,0), radius 6.6
  const pacmanSvg =
    `<g class="pm pm-move"><g class="pm-rot">` +
    `<path class="pac-top" d="M0 0L6.6 0A6.6 6.6 0 1 0-6.6 0Z" fill="${theme.pacman}"/>` +
    `<path class="pac-bot" d="M0 0L6.6 0A6.6 6.6 0 1 1-6.6 0Z" fill="${theme.pacman}"/>` +
    `</g></g>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
<defs><clipPath id="boardClip"><rect x="${padX - 2}" y="${padY - 4}" width="${cols * cell + 4}" height="${rows * cell + 8}" rx="4"/></clipPath></defs>
<style>${styles.join("")}</style>
<g clip-path="url(#boardClip)">
<g>${cellRects.join("")}</g>
<g>${snakeRects.join("")}</g>
${ghostMarkup.join("")}
${pacmanSvg}
</g>
<rect class="bar-bg" x="${padX}" y="${barY}" width="${barW}" height="6" rx="3"/>
<rect class="bar-fg" x="${padX}" y="${barY}" width="${barW}" height="6" rx="3"/>
</svg>`;
}

async function main() {
  console.log(`Fetching contribution calendar for ${USERNAME}...`);
  const grid = await fetchCalendar();
  const run = buildRelay(grid);

  console.log(
    `Snake x Pac-Man Relay: Snake ate ${run.eatSteps.length} (grew 3 -> ${run.snakeLen} segs, exited at step ${run.snakeEndStep}), Pac-Man + 2 ghosts rebuilt ${run.plantSteps.length} commits, total ${run.totalSteps} steps (${((run.totalSteps * STEP_MS) / 1000).toFixed(1)}s loop).`,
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
