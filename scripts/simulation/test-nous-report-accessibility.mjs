import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import axe from 'axe-core';
import { chromium, firefox, webkit } from 'playwright';

const { values } = parseArgs({ options: {
    original: { type: 'string', default: 'https://noesiis.com/reports/nous-goal-autonomy-2026-12-11' },
    simulation: { type: 'string', default: 'https://noesiis.com/reports/genesis-autonomy-simulation-2026-12-13' },
    protocol: { type: 'string' },
    engines: { type: 'string', default: 'chromium,webkit' },
} });
const browsers = { chromium, firefox, webkit };
const engines = [...new Set(values.engines.split(',').map(engine => engine.trim()))];
assert(engines.every(engine => Object.hasOwn(browsers, engine)), 'Use chromium, firefox or webkit in --engines.');
const url = name => /^(https?:|file:)/.test(name) ? name : pathToFileURL(resolve(name)).href;
const original = url(values.original);
const simulation = url(values.simulation);
const protocol = values.protocol && url(values.protocol);
const views = [{ width: 1280, height: 900 }, { width: 320, height: 800 }];
const axeTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const results = { passed: 0, failures: [] };

async function check(scope, name, run) {
    try {
        await run();
        results.passed += 1;
    } catch (error) {
        results.failures.push(`${scope} · ${name}: ${error.message}`);
    }
}

async function open(page, target) {
    const response = await page.goto(target, { waitUntil: 'domcontentloaded' });
    if (target.startsWith('http')) assert.equal(response?.status(), 200);
}

function mainHasAHeading(page) {
    return Promise.all([
        page.getByRole('main').count(),
        page.getByRole('heading', { level: 1 }).count(),
        page.locator('html').getAttribute('lang'),
    ]).then(([mains, headings, lang]) => {
        assert.equal(mains, 1);
        assert.equal(headings, 1);
        assert.match(lang, /^en(?:-|$)/i);
    });
}

async function assertFirstTabSkips(page, expectedId, scope) {
    const tab = process.platform === 'darwin' && scope.startsWith('webkit ') ? 'Alt+Tab' : 'Tab';
    await page.keyboard.press(tab);
    const focusedLink = page.locator(':focus');
    assert.match(await focusedLink.textContent({ timeout: 3_000 }), /skip/i);
    assert.equal(await focusedLink.getAttribute('href'), `#${expectedId}`);
    assert(await focusedLink.evaluate(element => {
        const rect = element.getBoundingClientRect();
        const outline = getComputedStyle(element);
        return rect.top >= 0 && rect.bottom <= window.innerHeight &&
            outline.outlineStyle !== 'none' && Number.parseFloat(outline.outlineWidth) > 0;
    }), 'Focused skip link is offscreen or has no visible outline.');
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => document.activeElement.id), expectedId);
}

async function assertReflow(page) {
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Page has horizontal overflow.');
    const spacing = await page.addStyleTag({ content: `
        body * { line-height: 1.5 !important; letter-spacing: .12em !important; word-spacing: .16em !important; }
        p { margin-block-end: 2em !important; }
    ` });
    try {
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
            'Page gains horizontal overflow with WCAG text spacing.');
        assert(await page.getByRole('heading', { level: 1 }).isVisible());
    } finally {
        await spacing.evaluate(element => element.remove());
    }
}

async function scan(scope, page) {
    await page.evaluate(axe.source);
    const result = await page.evaluate(tags => window.axe.run({ runOnly: { type: 'tag', values: tags } }), axeTags);
    const targets = items => items.map(item => [item.id, item.nodes.map(node => node.target.join(' '))]);
    const incompleteCounts = result.incomplete.map(item => `${item.id}=${item.nodes.length}`).join(', ') || 'none';
    console.log(`${scope}: axe rules passed=${result.passes.length}, violations=${result.violations.length}, manual review=${incompleteCounts}`);
    assert.deepEqual(targets(result.violations), []);
}

async function assertMobileTargets(controls, minimum = 24) {
    const tooSmall = await controls.evaluateAll((elements, size) => elements.flatMap(element => {
        const { width, height } = element.getBoundingClientRect();
        return width >= size && height >= size ? [] : [element.textContent.trim() || element.id];
    }), minimum);
    assert.deepEqual(tooSmall, [], `Control targets are smaller than ${minimum}×${minimum} CSS px.`);
}

async function testOriginal(page, scope, width) {
    await open(page, original);
    const sections = await page.locator('main > section[id]').evaluateAll(elements => elements.map(element => element.id));
    assert.equal(sections.length, 25, `${scope} original report must expose 25 sections`);
    assert.equal(new Set(sections).size, 25, `${scope} original section anchors must be unique`);
    const nav = page.getByRole('navigation', { name: 'Report sections' });
    await check(scope, 'page language, main and top heading', () => mainHasAHeading(page));
    await check(scope, 'first keyboard navigation step bypasses the table of contents', () => assertFirstTabSkips(page, 'main', scope));
    await check(scope, 'nested horizontal content has named regions', async () => {
        const labels = await page.locator('main .scroll[tabindex="0"]').evaluateAll(elements => elements.map(element => ({
            role: element.getAttribute('role'), name: element.getAttribute('aria-label'),
        })));
        assert(labels.length > 0);
        assert(labels.every(({ role, name }) => role === 'region' && name?.trim()));
        assert.equal(new Set(labels.map(({ name }) => name)).size, labels.length);
    });
    await check(scope, 'reflow and user text spacing', () => assertReflow(page));
    if (width === 320) await check(scope, 'table of contents target sizes', () => assertMobileTargets(nav.getByRole('link')));
    for (const id of sections) {
        await check(scope, `keyboard link and heading for #${id}`, async () => {
            const link = nav.locator(`a[href="#${id}"]`);
            assert.equal(await link.count(), 1);
            assert((await link.textContent()).trim());
            await link.focus();
            await page.keyboard.press('Enter');
            assert.equal(new URL(page.url()).hash, `#${id}`);
            const heading = page.locator(`#${id}`).getByRole('heading', { level: 2 }).first();
            assert((await heading.textContent()).trim());
        });
    }
    await check(scope, 'walkthrough disclosure opens and closes with keyboard', async () => {
        const disclosure = page.locator('#walkthrough details').first();
        const summary = disclosure.locator('summary');
        const before = await disclosure.evaluate(element => element.open);
        await summary.focus();
        await page.keyboard.press('Space');
        assert.equal(await disclosure.evaluate(element => element.open), !before);
        await page.keyboard.press('Space');
        assert.equal(await disclosure.evaluate(element => element.open), before);
    });
    await check(scope, 'axe WCAG 2.2 A/AA', () => scan(scope, page));
    return sections;
}

async function testSimulation(page, scope, width, sections) {
    const extras = [];
    const errors = [];
    page.on('request', request => {
        if (request.url() !== simulation) extras.push(request.url());
    });
    page.on('pageerror', error => errors.push(error.message));
    await open(page, simulation);
    const summary = page.getByRole('status');
    const nav = page.getByRole('navigation', { name: 'Report sections' });
    const seed = page.getByRole('spinbutton', { name: 'Fixture seed' });
    const runButton = page.getByRole('button', { name: 'Run all scenarios' });
    await check(scope, 'page language, main and top heading', () => mainHasAHeading(page));
    await check(scope, 'first keyboard navigation step bypasses controls to the displayed evidence', () => assertFirstTabSkips(page, 'scenario-title', scope));
    await check(scope, 'return from evidence to scenario navigation', async () => {
        const back = page.getByRole('link', { name: /back to report sections|return to report sections/i });
        assert.equal(await back.count(), 1);
        await back.focus();
        await page.keyboard.press('Enter');
        assert.equal(await page.evaluate(() => document.activeElement.id), 'scenario-nav-title');
    });
    await check(scope, 'automatic run announces all results', async () => {
        assert.equal(await summary.count(), 1);
        assert.match(await summary.textContent(), /240 of 240 checks passed across 50 paths and 25 report sections/);
    });
    await check(scope, 'labels and instructions for entering a seed', async () => {
        assert.equal(await seed.count(), 1);
        assert.equal(await runButton.count(), 1);
        const instructions = await seed.getAttribute('aria-describedby');
        assert(instructions, 'Seed field needs linked range instructions.');
        assert.match(await page.locator(`[id="${instructions}"]`).textContent(), /2[,.]?147[,.]?483[,.]?647/);
    });
    await check(scope, 'keyboard rerun updates the accessible status', async () => {
        await seed.fill('17');
        await seed.press('Enter');
        assert.match(await summary.textContent(), /240 of 240 checks passed.*Seed 17\./);
    });
    await check(scope, 'invalid seed leaves evidence intact and focuses the input', async () => {
        await seed.fill('-1');
        await runButton.focus();
        await page.keyboard.press('Enter');
        assert.equal(await seed.evaluate(element => element.validity.rangeUnderflow), true);
        assert.equal(await seed.evaluate(element => document.activeElement === element), true);
        assert.match(await summary.textContent(), /Seed 17\./);
        await seed.fill('17');
    });
    await check(scope, 'reflow and user text spacing', () => assertReflow(page));
    if (width === 320) await check(scope, 'simulation control target sizes', async () => {
        await assertMobileTargets(nav.getByRole('button'), 44);
        await assertMobileTargets(runButton, 44);
        await assertMobileTargets(seed, 44);
        await assertMobileTargets(page.getByRole('link', { name: /back to report sections|return to report sections/i }), 44);
    });
    await check(scope, 'all report sections have a named scenario button', async () => {
        assert.deepEqual(await nav.getByRole('button').evaluateAll(elements => elements.map(element => element.dataset.scenario)), sections);
    });
    for (const id of sections) {
        await check(scope, `accessible results and source for #${id}`, async () => {
            const button = nav.locator(`button[data-scenario="${id}"]`);
            assert.equal(await button.count(), 1);
            const name = (await button.textContent()).trim();
            assert(name);
            await button.focus();
            await page.keyboard.press('Enter');
            assert.equal(await button.getAttribute('aria-current'), 'true');
            assert.equal(await nav.locator('[aria-current="true"]').count(), 1);
            const statusTitle = page.getByRole('heading', { name, level: 2, exact: true });
            assert.equal(await statusTitle.evaluate(element => document.activeElement === element), true);
            const evidence = page.getByRole('article', { name, exact: true });
            assert.deepEqual(await evidence.getByRole('heading', { level: 3 }).allTextContents(), ['Expected path', 'Edge case']);
            assert.equal(await evidence.getByText('Passed', { exact: true }).count(), 2);
            const sourceLink = evidence.getByRole('link', { name: /read this section/i });
            assert.equal(new URL(await sourceLink.getAttribute('href'), simulation).hash, `#${id}`);
            const sourcePath = new URL(await sourceLink.getAttribute('href'), simulation).pathname;
            assert.match(sourcePath, /\/reports\/nous-goal-autonomy-2026-12-11(?:\.html)?$/);
        });
    }
    await check(scope, 'simulation remains offline except for the document request', () => {
        assert.deepEqual(errors, []);
        assert.deepEqual(extras, []);
    });
    await check(scope, 'axe WCAG 2.2 A/AA', () => scan(scope, page));
}

async function testProtocol(page, scope, sections) {
    await open(page, protocol);
    await check(scope, 'page language, main and top heading', () => mainHasAHeading(page));
    await check(scope, 'first keyboard navigation step bypasses the page header', () => assertFirstTabSkips(page, 'content', scope));
    await check(scope, 'reflow and user text spacing', () => assertReflow(page));
    await check(scope, 'coverage table links to all 25 design sections', async () => {
        const table = page.getByRole('table', { name: /selected observable outcomes/i });
        assert.equal(await table.count(), 1);
        assert.equal(await table.getByRole('columnheader').count(), 2);
        assert.equal(await table.getByRole('rowheader').count(), sections.length);
        const links = await table.getByRole('link').evaluateAll(elements => elements.map(element => ({
            name: element.textContent.trim(), path: new URL(element.href).pathname, id: element.hash.slice(1),
        })));
        assert.deepEqual(links.map(link => link.id), sections);
        assert(links.every(link => link.name && /\/reports\/nous-goal-autonomy-2026-12-11(?:\.html)?$/.test(link.path)));
    });
    await check(scope, 'axe WCAG 2.2 A/AA', () => scan(scope, page));
}

for (const engine of engines) {
    const browser = await browsers[engine].launch();
    try {
        for (const viewport of views) {
            const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
            try {
                context.setDefaultTimeout(6_000);
                const reportPage = await context.newPage();
                const simPage = await context.newPage();
                const scope = `${engine} ${viewport.width}px`;
                const sections = await testOriginal(reportPage, `${scope} original`, viewport.width);
                await testSimulation(simPage, `${scope} simulation`, viewport.width, sections);
                if (protocol) await testProtocol(await context.newPage(), `${scope} protocol`, sections);
            } finally {
                await context.close();
            }
        }
    } finally {
        await browser.close();
    }
}

console.log(`${results.passed} browser checks passed, ${results.failures.length} failed. Axe incomplete results require human review.`);
for (const failure of results.failures) console.error(failure);
if (results.failures.length) process.exitCode = 1;
