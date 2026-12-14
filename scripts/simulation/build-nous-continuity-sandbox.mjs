import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const output = new URL('../../docs/reports/nous-continuity-simulator-2026-12-13.html', import.meta.url);
const bundle = await build({
    absWorkingDir: fileURLToPath(new URL('../../', import.meta.url)),
    entryPoints: [fileURLToPath(new URL('./nous-continuity-sandbox-browser.mjs', import.meta.url))],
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
<title>Nous continuity simulator</title>
<meta name="description" content="Run fictional Nous recovery and queue tests with a virtual clock, synthetic state, and no Grid connection.">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${hash}'; connect-src 'none'; base-uri 'none'; form-action 'none'">
<style>
:root { color-scheme:light; --page:#edf3ee; --paper:#fffefa; --ink:#1d2b2a; --muted:#465a56; --line:#bfcec6; --accent:#125b47; --error:#873624; }
* { box-sizing:border-box; }
body { margin:0; background:var(--page); color:var(--ink); font:1rem/1.55 system-ui,sans-serif; }
main { width:min(100%,72rem); margin:auto; padding:1.25rem clamp(1rem,5vw,3.5rem) 3rem; }
a { color:var(--accent); text-underline-offset:.2em; }
:focus-visible { outline:3px solid var(--accent); outline-offset:3px; }
.skip { position:absolute; top:.5rem; left:.5rem; z-index:1; padding:.75rem; background:var(--paper); transform:translateY(calc(-100% - 1rem)); }
.skip:focus { transform:none; }
nav ul { display:flex; flex-wrap:wrap; column-gap:1.25rem; list-style:none; margin:0; padding:0; }
nav a { display:inline-flex; align-items:center; min-height:44px; }
h1 { font:clamp(2.5rem,6vw,4.5rem)/1.04 Georgia,serif; letter-spacing:-.035em; margin:1rem 0 .75rem; }
header p { color:var(--muted); max-width:63ch; margin:0 0 1.5rem; }
h2,h3 { line-height:1.2; }
.panel, .case { background:var(--paper); border:1px solid var(--line); border-radius:.65rem; padding:clamp(1rem,3vw,1.6rem); }
.panel h2, .case h3 { margin:0; }
.controls { display:grid; grid-template-columns:minmax(0,1.55fr) minmax(0,1fr); align-items:start; gap:1.25rem; margin-top:1rem; }
fieldset { min-width:0; padding:0; margin:0; border:0; }
legend, .seed label { font-weight:700; padding:0; }
.choice { min-height:44px; display:flex; align-items:center; gap:.6rem; }
.choice input { accent-color:var(--accent); width:1.1rem; height:1.1rem; margin:0; flex:none; }
.help { display:block; color:var(--muted); font-size:.9rem; margin:.3rem 0 0; }
.seed input { display:block; font:inherit; color:var(--ink); min-height:44px; width:min(100%,13rem); padding:.5rem; margin-top:.35rem; border:1px solid #617770; border-radius:.35rem; background:var(--paper); }
button { font:inherit; font-weight:700; min-height:44px; padding:.5rem 1rem; border:1px solid var(--accent); border-radius:.35rem; background:var(--accent); color:#fff; margin-top:1rem; cursor:pointer; }
button:hover { background:#104837; }
#results-title { margin:1.5rem 0 .65rem; scroll-margin-top:1rem; }
#run-status { background:#dceee3; padding:.65rem .9rem; border-radius:.4rem; color:#12513d; font-weight:700; }
#run-status[data-result="failed"] { background:#f6e6df; color:var(--error); }
#case-results { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:.75rem; list-style:none; padding:0; }
.case { min-width:0; overflow-wrap:anywhere; }
.case p { color:var(--muted); margin:.65rem 0; }
.case-heading { display:flex; align-items:start; justify-content:space-between; gap:.6rem; }
.case-heading span { border:1px solid currentColor; border-radius:.3rem; padding:.02rem .45rem; font-weight:700; }
.pass { color:var(--accent); }
.fail { color:var(--error); }
summary { min-height:44px; padding:.6rem .1rem; color:var(--accent); font-weight:650; cursor:pointer; }
.trace { margin:.15rem 0 0; padding-inline-start:1.5rem; }
.trace li { margin-bottom:.3rem; }
@media(max-width:680px) { .controls, #case-results { grid-template-columns:1fr; } }
</style>
</head>
<body>
<a class="skip" href="#results-title">Skip to test results</a>
<main>
<header>
<nav aria-label="Related reports"><ul>
<li><a href="https://noesiis.com/reports/nous-goal-autonomy-2026-12-11">Autonomy design report</a></li>
<li><a href="https://noesiis.com/reports/genesis-autonomy-simulation-2026-12-13">All-section simulation</a></li>
<li><a href="https://noesiis.com/reports/nous-autonomy-accessibility-protocol-2026-12-13">Testing protocol</a></li>
</ul></nav>
<h1>Nous continuity simulator</h1>
<p>Rehearse scheduler interruptions and recovery with fictional Nous, a virtual clock, and disposable in-browser state. The simulation needs no account or Grid connection.</p>
</header>
<section class="panel" aria-labelledby="controls-title">
<h2 id="controls-title">Run the test cases</h2>
<form id="run-form">
<div class="controls">
<fieldset aria-describedby="profile-help">
<legend>Scheduler profile</legend>
<label class="choice"><input type="radio" name="profile" value="recovery" checked> Recovery scheduler</label>
<label class="choice"><input type="radio" name="profile" value="pending-only"> Faulty pending-only scheduler</label>
<p class="help" id="profile-help">Choose the deliberately faulty profile to see which cases detect lost work or starvation.</p>
</fieldset>
<div class="seed">
<label for="seed">Fixture seed</label>
<input id="seed" name="seed" type="number" inputmode="numeric" value="20261213" min="0" max="2147483647" step="1" required aria-describedby="seed-help">
<p class="help" id="seed-help">Whole number from 0 to 2,147,483,647. Reuse it to repeat the same run.</p>
</div>
</div>
<button type="submit">Run continuity tests</button>
</form>
</section>
<section aria-labelledby="results-title">
<h2 id="results-title" tabindex="-1">Test results</h2>
<p id="run-status" role="status">Preparing the simulation…</p>
<ul id="case-results" role="list"></ul>
<noscript><p>Enable JavaScript to run the fictional test cases in this browser.</p></noscript>
</section>
</main>
<script>${script}</script>
</body>
</html>
`;

if (process.argv.includes('--check')) {
    if (await readFile(output, 'utf8') !== page) throw new Error('Continuity simulator HTML is stale.');
    process.stdout.write('Continuity simulator HTML is up to date.\n');
} else {
    await writeFile(output, page);
    process.stdout.write('Wrote the self-contained continuity simulator.\n');
}
