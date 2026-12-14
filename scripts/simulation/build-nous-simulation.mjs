import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const output = new URL('../../docs/reports/genesis-autonomy-simulation-2026-12-13.html', import.meta.url);
const bundle = await build({
    absWorkingDir: fileURLToPath(new URL('../../', import.meta.url)),
    entryPoints: [fileURLToPath(new URL('./nous-simulation-browser.mjs', import.meta.url))],
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: 'es2020',
    legalComments: 'none',
});
const script = bundle.outputFiles[0].text.trimEnd().replace(/<\/script/gi, '<\\/script');
const hash = createHash('sha256').update(script).digest('base64');
const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Genesis Autonomy Simulation</title>
<meta name="description" content="Run expected and failure scenarios for all 25 sections of the Noēsis autonomy report, with traces and assertion results.">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${hash}'; base-uri 'none'; form-action 'none'">
<style>
:root{color-scheme:light;--canvas:#f6f5f0;--ink:#13222b;--soft:#4b5d64;--line:#d7dfdc;--paper:#fffefa;--accent:#156f5b;--pass:#176446;--fail:#a42d25}
*{box-sizing:border-box}
body{margin:0;background:var(--canvas);color:var(--ink);font:16px/1.55 system-ui,sans-serif}
main{max-width:1360px;margin:auto;padding:40px clamp(18px,5vw,66px) 55px}
a{color:var(--accent);text-underline-offset:3px}
.skip{position:absolute;top:8px;left:8px;z-index:1;padding:10px 14px;background:var(--paper);transform:translateY(calc(-100% - 12px))}
.skip:focus{transform:none}
:focus-visible{outline:3px solid #146a5b;outline-offset:4px}
header{max-width:76ch;margin-bottom:25px}
h1{font:clamp(2.25rem,5vw,4.15rem)/1.04 Georgia,serif;letter-spacing:-.04em;margin:17px 0 12px;font-weight:500}
header p{margin:0;color:var(--soft)}
form{display:flex;align-items:end;flex-wrap:wrap;gap:12px;margin:16px 0}
label{display:block;font-size:.88rem;font-weight:650;color:var(--soft)}
input,button{font:inherit;min-height:44px}
#seed-help{display:block;margin-top:4px;color:var(--soft);font-size:.82rem}
input{display:block;width:12ch;margin-top:5px;padding:7px 9px;background:var(--paper);border:1px solid #9caea8;border-radius:5px;color:var(--ink)}
form button{background:#125844;color:white;border:1px solid #125844;border-radius:5px;padding:8px 16px;cursor:pointer;font-weight:650}
form button:hover{background:#0b4333}
#result-summary{padding:12px 16px;background:#e0efe7;border:1px solid #b6d2bf;color:#1e5040;font-weight:650;margin:0 0 22px;border-radius:6px}
#result-summary[data-status="failed"]{background:#fce9e2;border-color:#e3bbaf;color:#8a2b24}
.workspace{display:grid;grid-template-columns:minmax(205px,252px) minmax(0,1fr);gap:23px;align-items:start}
nav,article,.analysis{background:var(--paper);border:1px solid var(--line);border-radius:8px}
nav{padding:15px 13px}
nav h2{font-size:1rem;margin:0 7px 8px}
#scenario-title{scroll-margin-top:12px}
#scenario-return{display:inline-flex;align-items:center;min-height:44px;margin-top:12px}
nav ol{padding:0;list-style:none;margin:0;display:grid;gap:2px}
nav button{width:100%;text-align:left;cursor:pointer;padding:7px 8px;color:var(--ink);border:1px solid transparent;border-radius:4px;background:transparent;font-size:.88rem}
nav button:hover,nav button[aria-current]{background:#e2efe9}
nav button[aria-current]{font-weight:650;border-color:#bcd5c8}
article{padding:clamp(17px,3vw,34px);min-width:0}
article h2{font:clamp(1.65rem,3vw,2.5rem)/1.18 Georgia,serif;font-weight:500;margin:0}
#scenario-description{color:var(--soft);margin:10px 0}
#scenario-results{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;margin-top:22px}
.path{padding:15px;border:1px solid var(--line);border-radius:6px;min-width:0}
.path-heading{display:flex;gap:12px;justify-content:space-between;align-items:baseline}
h3{font-size:1.04rem;margin:0}
.pass,.fail{font-size:.79rem;font-weight:750}
.pass{color:var(--pass)}.fail{color:var(--fail)}
.trace{margin:12px 0;padding-left:1.35rem;font-size:.91rem;color:var(--soft)}
.trace li{padding:.19rem 0;overflow-wrap:anywhere}
.checks{list-style:none;margin:14px 0 0;padding:0}
.checks li{display:grid;grid-template-columns:2.2rem minmax(0,1fr);gap:7px;border-top:1px solid var(--line);padding:8px 0;font-size:.87rem;overflow-wrap:anywhere}
.checks p{margin:.05rem 0 0;color:var(--soft)}
.analysis{margin:24px 0 0;padding:16px 22px;font-size:.92rem}
.analysis h2{font-size:1.05rem;margin:0}.analysis ul{margin:.55rem 0 0;padding-left:1.15rem}
.analysis li{padding:.23rem 0}
@media(max-width:1000px){#scenario-results{grid-template-columns:1fr}}
@media(max-width:680px){main{padding-top:24px}.workspace{grid-template-columns:1fr}nav ol{max-height:235px;overflow:auto}}
</style>
</head>
<body><a class="skip" href="#scenario-title">Skip to scenario results</a><main>
<header>
<a href="https://noesiis.com/reports/nous-goal-autonomy-2026-12-11">← Autonomy design report</a> · <a href="https://noesiis.com/reports/nous-autonomy-accessibility-protocol-2026-12-13">Continuity and accessibility test results</a> · <a href="https://noesiis.com/reports/nous-continuity-simulator-2026-12-13">Run continuity tests</a>
<h1>Genesis autonomy simulation</h1>
<p>Explore a normal path and an edge case for every report section. The page runs the fictional scenarios automatically in your browser. It needs no account, keys, or connection to the Grid.</p>
</header>
<form id="run-form">
<div><label for="seed">Fixture seed<input id="seed" type="number" value="20261213" min="0" max="2147483647" step="1" aria-describedby="seed-help" required></label>
<span id="seed-help">Whole number from 0 to 2,147,483,647.</span></div>
<button type="submit">Run all scenarios</button>
</form>
<p id="result-summary" role="status">Preparing simulation checks…</p>
<div class="workspace">
<nav aria-label="Report sections"><h2 id="scenario-nav-title" tabindex="-1">Report sections</h2><ol id="scenario-list"></ol></nav>
<article aria-labelledby="scenario-title">
<h2 id="scenario-title" tabindex="-1">Scenario results</h2>
<p id="scenario-description"></p>
<a id="source-section" href="https://noesiis.com/reports/nous-goal-autonomy-2026-12-11">Read this section in the report</a>
<div id="scenario-results"></div>
<a id="scenario-return" href="#scenario-nav-title">Back to report sections</a>
</article>
</div>
<section class="analysis" aria-labelledby="analysis-title">
<h2 id="analysis-title">How to interpret the results</h2>
<ul>
<li>Each path compares observed fixture outcomes with explicit expectations. A passing edge case means the simulated system handled the failure or refusal as expected.</li>
<li>The peer workflow uses two fictional Nous on one fictional Grid. Its independent verification, Deploy and Notice events belong to that simulation.</li>
<li>Live account access, production write permissions, user comprehension, provider cost and resource use require separate observations. This page makes no live requests.</li>
</ul>
</section>
<noscript><p>Enable JavaScript to run the fixture checks in this browser.</p></noscript>
</main><script>${script}</script></body></html>
`;

if (process.argv.includes('--check')) {
    if (await readFile(output, 'utf8') !== page) throw new Error('The simulation report is stale.');
    process.stdout.write('Simulation HTML is up to date.\n');
} else {
    await writeFile(output, page);
    process.stdout.write('Wrote the self-contained simulation report.\n');
}
