// Draws my desk (a render of the 3D room at me.aiity.de) with live data on top. No dependencies.
// Public data only: the token of the workflow cannot see private repositories.
// Weather: MET Norway (CC BY 4.0). Usage: node room/build.mjs out/room.svg [--demo]
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const USER = "enrzh", TZ = "Europe/Berlin", LAT = 51.22, LON = 6.78;
const out = process.argv[2] || "out/room.svg", demo = process.argv.includes("--demo");
const arg = (k) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || "").split("=")[1];
const file = (n) => new URL("./assets/" + n, import.meta.url);
const uri = (n, t) => `data:image/${t};base64,${readFileSync(file(n)).toString("base64")}`;
const geo = JSON.parse(readFileSync(file("geo.json")));
const esc = (s) => String(s).replace(/[\u0000-\u001f]/g, " ").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const cut = (s, n) => { const a = [...s]; return a.length > n ? a.slice(0, n - 1).join("") + "…" : s; };
const f1 = (n) => +n.toFixed(2);
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

/* ---- data ---- */
async function gh(path, body) {
  const r = await fetch("https://api.github.com" + path, {
    method: body ? "POST" : "GET", body: body && JSON.stringify(body), signal: AbortSignal.timeout(20000),
    headers: { accept: "application/vnd.github+json", "user-agent": USER + "-readme", ...(process.env.GITHUB_TOKEN && { authorization: "Bearer " + process.env.GITHUB_TOKEN }) },
  });
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return r.json();
}
async function github() {
  const repos = (await gh(`/users/${USER}/repos?type=owner&sort=pushed&per_page=100`)).filter((r) => !r.fork && !r.private && r.name !== USER && r.size > 0);
  const commits = (await Promise.all(repos.slice(0, 10).map((r) => gh(`/repos/${r.full_name}/commits?per_page=8`).then((l) => l.map((c) => ({
    repo: r.name, sha: c.sha.slice(0, 7), msg: c.commit.message.split("\n")[0], date: c.commit.author.date, bot: /\[bot\]/.test(c.commit.author.name) || c.parents.length > 1,
  }))).catch(() => [])))).flat().filter((c) => !c.bot).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 14);
  const sum = {};
  for (const l of await Promise.all(repos.map((r) => gh(`/repos/${r.full_name}/languages`).catch(() => ({}))))) for (const [k, v] of Object.entries(l)) sum[k] = (sum[k] || 0) + v;
  const total = Object.values(sum).reduce((a, b) => a + b, 0) || 1;
  const langs = Object.entries(sum).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([n, v]) => [n, v / total]);
  if (!commits.length) throw new Error("no commits found");
  const weeks = await gh("/graphql", { query: `{user(login:"${USER}"){contributionsCollection{contributionCalendar{weeks{contributionDays{contributionLevel}}}}}}` })
    .then((r) => r.data.user.contributionsCollection.contributionCalendar.weeks.map((w) => w.contributionDays.map((d) => ["NONE", "FIRST_QUARTILE", "SECOND_QUARTILE", "THIRD_QUARTILE", "FOURTH_QUARTILE"].indexOf(d.contributionLevel))))
    .catch((e) => (console.warn("contributions:", e.message), []));
  return { commits, langs, weeks };
}
async function weather() {
  const r = await fetch(`https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${LAT}&lon=${LON}`, { headers: { "user-agent": `${USER}-readme github.com/${USER}/${USER}` }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error("weather: " + r.status);
  const s = (await r.json()).properties.timeseries, now = Date.now(), t = s.filter((x) => Date.parse(x.time) <= now).pop() || s[0];
  return { code: t.data.next_1_hours.summary.symbol_code, temp: Math.round(t.data.instant.details.air_temperature) };
}
const sample = {
  commits: Array.from({ length: 14 }, (_, i) => ({ repo: ["demo-app", "demo-web"][i % 2], sha: "abc12" + (10 + i), msg: "Sample commit message number " + (i + 1) })),
  langs: [["Swift", .4], ["TypeScript", .25], ["Rust", .15], ["JavaScript", .12], ["Python", .08]],
  weeks: Array.from({ length: 53 }, () => Array.from({ length: 7 }, () => Math.floor(rnd() * 5))),
};
const { commits, langs, weeks } = demo ? sample : await github();
const wx = arg("code") ? { code: arg("code"), temp: 7 } : await weather().catch((e) => (console.warn(e.message), null));

/* ---- time of day: same rule as the room itself ---- */
const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date()).map((x) => [x.type, x.value]));
const h = +p.hour + p.minute / 60, doy = (Date.UTC(p.year, p.month - 1, p.day) - Date.UTC(p.year, 0, 0)) / 864e5;
const c0 = Math.cos((2 * Math.PI * (doy - 172)) / 365), noon = 12.6 + 0.5 * c0, half = 6.15 + 2.25 * c0;
const mood = arg("mood") || (Math.abs(h - noon - half) < 0.75 || Math.abs(h - noon + half) < 0.6 ? "dusk" : h > noon - half && h < noon + half ? "day" : "night");
const newYear = (p.month + p.day === "1231" && h >= 18) || (p.month + p.day === "0101" && h < 6);

/* ---- perspective: unit square -> quad (TL, TR, BR, BL) ---- */
function homography([[x0, y0], [x1, y1], [x2, y2], [x3, y3]]) {
  const a1 = x1 - x2, a2 = x3 - x2, a3 = x0 - x1 + x2 - x3, b1 = y1 - y2, b2 = y3 - y2, b3 = y0 - y1 + y2 - y3, d = a1 * b2 - a2 * b1;
  const g = (a3 * b2 - a2 * b3) / d, k = (a1 * b3 - a3 * b1) / d;
  return (u, v) => { const w = g * u + k * v + 1; return [((x1 - x0 + g * x1) * u + (x3 - x0 + k * x3) * v + x0) / w, ((y1 - y0 + g * y1) * u + (y3 - y0 + k * y3) * v + y0) / w]; };
}
const pts = (l) => l.map((q) => q.map(f1).join(",")).join(" ");
// affine frame along the line v: x runs 0..w over u0..u1, y is in the same units
function lineMatrix(H, u0, u1, v, w, vh, hUnits) {
  const a = H(u0, v), b = H(u1, v), m = (u0 + u1) / 2, t = H(m, v - vh / 2), s = H(m, v + vh / 2);
  return `matrix(${[(b[0] - a[0]) / w, (b[1] - a[1]) / w, (s[0] - t[0]) / hUnits, (s[1] - t[1]) / hUnits, a[0], a[1]].map((n) => +n.toFixed(4)).join(" ")})`;
}

/* ---- monitor ---- */
const S = homography(geo.screen), COLS = 38, PER = 7, PAGE = 9;
const row = (v, body, cls = "", style = "") => `<g transform="${lineMatrix(S, .035, .97, v, COLS * 10, .1, 27)}"><text${cls && ` class="${cls}"`}${style && ` style="${style}"`}>${body}</text></g>`;
const pages = []; for (let i = 0; i < commits.length; i += PER) pages.push(commits.slice(i, i + PER));
const total = pages.length * PAGE;
let screen = row(.09, `<tspan class="am">enrico@desk</tspan>:~$ git log --all`);
pages.forEach((pg, i) => {
  screen += `<g class="${pages.length > 1 ? `pg p${i}` : ""}">` + pg.map((c, j) => {
    const repo = cut(c.repo, 11);
    return row(.205 + j * .097, `<tspan class="am">${esc(repo)}</tspan> ${esc(cut(c.msg, COLS - [...repo].length - 1))}`, "ln", `animation-delay:${f1(i * PAGE + j * .22)}s`);
  }).join("") + "</g>";
});
const code = (wx ? wx.code : "").replace(/_.*/, "");
const nice = code.replace(/^(light|heavy)/, "$1 ").replace(/showers/, " showers").replace(/andthunder/, " + thunder").replace("partlycloudy", "partly cloudy").replace("clearsky", "clear sky").replace(/\s+/g, " ");
screen += row(.93, `<tspan class="dim">${esc([wx && `${wx.temp}°C ${nice}`, `updated ${p.hour}:${p.minute}`].filter(Boolean).join(" · "))}</tspan> <tspan class="cur">█</tspan>`);

/* ---- one book per language ---- */
const COLORS = { Swift: "#F05138", TypeScript: "#3178c6", JavaScript: "#f1e05a", Rust: "#dea584", Python: "#3572A5", HTML: "#e34c26", CSS: "#663399", Shell: "#89e051", Go: "#00ADD8", "C++": "#f34b7d", C: "#888888", Kotlin: "#A97BFF", PHP: "#4F5D95", Vue: "#41b883", Java: "#b07219", Dockerfile: "#384d54", "Objective-C": "#438eff", Metal: "#8f14e9", Ruby: "#a01520", "C#": "#178600" };
const books = geo.spines.map((q, i) => {
  const l = langs[4 - i], H = homography(q), col = l ? COLORS[l[0]] || "#5b6ee1" : "#6b6b72";
  let s = `<polygon points="${pts(q)}" fill="${col}" style="mix-blend-mode:multiply"/><polygon points="${pts(q)}" fill="${col}" opacity="${mood === "day" ? .55 : .38}"/>`;
  if (l) { const n = parseInt(col.slice(1), 16), lum = (.3 * (n >> 16) + .59 * ((n >> 8) & 255) + .11 * (n & 255)); s += `<g transform="${lineMatrix(H, .06, .94, .74, 220, 1, 27)}"><text class="bk" fill="${lum > 150 ? "#1b1712" : "#fff6e6"}">${esc(l[0])}<tspan x="220" text-anchor="end">${l[1] < .01 ? "<1" : Math.round(l[1] * 100)}%</tspan></text></g>`; }
  return s;
}).join("");

/* ---- contributions, inked on the GitHub drawing ---- */
const wall = homography(geo.wall), wk = weeks.slice(-38);
const CW = .0196, CH = CW * 1.4 / 1.1;      // the wall quad is 1.4 x 1.1 m
const at = (() => { let best = [0, 0], bd = 1e9; for (let u = -.3; u < .6; u += .004) for (let v = .5; v < 1; v += .004) { const [x, y] = wall(u, v), d = (x - 1046) ** 2 + (y - 12) ** 2; if (d < bd) { bd = d; best = [u, v]; } } return best; })();
const ink = wk.map((w, i) => w.map((l, j) => { if (l < 0) return ""; const u = at[0] + i * CW * .72, v = at[1] + j * CH * .72, a = CW * .56, b = CH * .56; return `<polygon points="${pts([wall(u, v), wall(u + a, v), wall(u + a, v + b), wall(u, v + b)])}" opacity="${[.1, .35, .55, .78, 1][l]}"/>`; }).join("")).join("");

/* ---- weather behind the glass ---- */
const heavy = /heavy/.test(code), light = /light/.test(code), rain = /rain|sleet/.test(code), snow = /snow|sleet/.test(code), fog = /fog/.test(code), thunder = /thunder/.test(code);
const cloud = fog ? .82 : rain || snow ? .62 : code === "cloudy" ? .6 : code === "partlycloudy" ? .28 : 0;
const grey = { night: "#1b2130", dusk: "#5a5168", day: "#a9b2bb" }[mood];
let sky = cloud ? `<rect width="260" height="460" fill="${grey}" opacity="${cloud}"/>` : "";
if (cloud) for (let i = 0; i < 5; i++) sky += `<ellipse class="cl" style="animation-delay:-${i * 17}s" cx="${f1(rnd() * 260)}" cy="${f1(30 + rnd() * 230)}" rx="${f1(90 + rnd() * 80)}" ry="${f1(16 + rnd() * 20)}" fill="${mood === "day" ? "#e6eaed" : "#4a5468"}" opacity=".3" filter="url(#soft)"/>`;
if (!cloud && mood === "night") for (let i = 0; i < 22; i++) sky += `<circle class="st" style="animation-delay:-${f1(rnd() * 6)}s" cx="${f1(rnd() * 250)}" cy="${f1(rnd() * 270)}" r="${f1(.8 + rnd())}" fill="#dfe6ff"/>`;
if (rain) for (let i = 0; i < (heavy ? 90 : light ? 34 : 60); i++) { const l = 14 + rnd() * 18, d = f1(.55 + rnd() * .4); sky += `<path class="rn" style="animation-duration:${d}s;animation-delay:-${f1(rnd())}s" d="M${f1(rnd() * 290)} -40l-${f1(l * .16)} ${f1(l)}" stroke="${mood === "day" ? "#f4f8fb" : "#b9c9ea"}" stroke-width="1.5" opacity="${f1(.35 + rnd() * .4)}"/>`; }
if (snow) for (let i = 0; i < (heavy ? 80 : light ? 34 : 55); i++) sky += `<circle class="sn" style="animation-duration:${f1(5 + rnd() * 5)}s;animation-delay:-${f1(rnd() * 10)}s" cx="${f1(rnd() * 280)}" cy="-10" r="${f1(1.3 + rnd() * 2)}" fill="#fff" opacity=".85"/>`;
if (thunder) sky += `<rect class="fl" width="260" height="460" fill="#dfe6ff"/>`;
if (newYear) for (const [x, y, col, d] of [[105, 238, "#ffd27a", 0], [205, 262, "#ff7a8a", 1.3], [150, 300, "#8ad8ff", 2.4], [30, 270, "#b6ff9a", 3.3]]) sky += `<g transform="translate(${x} ${y})"><g class="fw" style="animation-delay:${d}s" stroke="${col}" stroke-width="2" stroke-linecap="round">${Array.from({ length: 12 }, (_, k) => { const a = (k * Math.PI) / 6; return `<path d="M${f1(Math.cos(a) * 9)} ${f1(Math.sin(a) * 9)}L${f1(Math.cos(a) * 30)} ${f1(Math.sin(a) * 30)}"/>`; }).join("")}</g></g>`;

/* ---- picture ---- */
const [cx0, cy0, cx1, cy1] = geo.cat, on = 100 / pages.length;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 800" width="1600" height="800" role="img" aria-label="My desk: latest commits on the monitor, the weather outside, a book per language and a sleeping cat">
<style>
text{font:600 17px ui-monospace,SFMono-Regular,Menlo,Consolas,"DejaVu Sans Mono",monospace;fill:#7df0a4;white-space:pre}
.am{fill:#f3c06b}.dim{fill:#5fae7b}.bk{font:700 17px ui-sans-serif,system-ui,-apple-system,"Segoe UI",Helvetica,Arial,sans-serif;fill:inherit}
.p1,.p2{opacity:0}
@media (prefers-reduced-motion:no-preference){
.pg{animation:pg ${total}s linear infinite}${pages.map((_, i) => `.p${i}{animation-delay:${i * PAGE}s}`).join("")}
.ln{animation:ln ${total}s linear infinite backwards}
.cur{animation:bl 1.1s steps(2,jump-none) infinite}
.cat{animation:br 4.2s ease-in-out infinite;transform-origin:${(cx0 + cx1) / 2}px ${cy1}px}
.z{opacity:0;animation:z 6s linear infinite}
.rn{animation:rn .8s linear infinite}.sn{animation:sn 7s linear infinite}.st{animation:st 5s ease-in-out infinite}
.cl{animation:cl 85s linear infinite}.fl{opacity:0;animation:fl 11s linear infinite}.fw{opacity:0;animation:fw 4.4s ease-out infinite}}
@media (prefers-reduced-motion:reduce){.z,.fl{display:none}}
@keyframes pg{0%,${f1(on - .5)}%{opacity:1}${f1(on)}%,100%{opacity:${pages.length > 1 ? 0 : 1}}}
@keyframes ln{0%{opacity:0}.6%,100%{opacity:1}}
@keyframes bl{0%{opacity:1}100%{opacity:0}}
@keyframes br{50%{transform:scale(1.006,1.028)}}
@keyframes z{0%{opacity:0;transform:none}15%{opacity:.9}75%{opacity:.5}90%,100%{opacity:0;transform:translate(-26px,-74px)}}
@keyframes rn{to{transform:translate(-85px,540px)}}
@keyframes sn{to{transform:translate(-30px,490px)}}
@keyframes st{50%{opacity:.25}}
@keyframes cl{0%{transform:translateX(-330px)}100%{transform:translateX(330px)}}
@keyframes fl{0%,91%{opacity:0}92%{opacity:.7}93%{opacity:.1}94%{opacity:.5}96%,100%{opacity:0}}
@keyframes fw{0%{opacity:0;transform:scale(.1)}8%{opacity:1}35%{opacity:.9;transform:scale(1)}60%,100%{opacity:0;transform:translateY(12px) scale(1.12)}}
</style>
<defs><filter id="soft" x="-30%" y="-60%" width="160%" height="220%"><feGaussianBlur stdDeviation="9"/></filter>
<mask id="glass" maskUnits="userSpaceOnUse" x="0" y="0" width="260" height="460"><image width="260" height="460" href="${uri("glass.png", "png")}"/></mask>
<clipPath id="scr"><polygon points="${pts(geo.screen)}"/></clipPath></defs>
<image width="1600" height="800" href="${uri(mood + ".jpg", "jpeg")}"/>
<g mask="url(#glass)">${sky}</g>
<g fill="#1f3d8a" style="mix-blend-mode:multiply">${ink}</g>
<polygon points="${pts(geo.screen)}" fill="#050907"/>
<g clip-path="url(#scr)">${screen}</g>
${books}
<image class="cat" x="${cx0}" y="${cy0}" width="${cx1 - cx0}" height="${cy1 - cy0}" href="${uri(`cat-${mood}.webp`, "webp")}"/>
${[0, 2, 4].map((d, i) => `<text class="z" style="animation-delay:${d}s;fill:#f6e7cf;font-size:${20 + i * 5}px" x="${cx0 + 14}" y="${cy0 + 22}">z</text>`).join("")}
</svg>`;
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, svg);
console.log(`${out}: ${(svg.length / 1024) | 0} KB, ${mood}, ${wx ? wx.code : "no weather"}, ${commits.length} commits, ${langs.map((l) => l[0]).join(", ")}, ${weeks.length} weeks`);
