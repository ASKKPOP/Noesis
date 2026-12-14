import { runReportSimulation } from './nous-report-simulation.mjs';

const byId = id => document.getElementById(id);
const form = byId('run-form');
const seed = byId('seed');
const list = byId('scenario-list');
const summary = byId('result-summary');
const title = byId('scenario-title');
const description = byId('scenario-description');
const source = byId('source-section');
const results = byId('scenario-results');
let activeId;
let report;

function element(tag, content, className) {
    const node = document.createElement(tag);
    if (content !== undefined) node.textContent = String(content);
    if (className) node.className = className;
    return node;
}

function renderVariant(variant) {
    const section = element('section', undefined, 'path');
    const heading = element('div', undefined, 'path-heading');
    heading.append(element('h3', variant.adverse ? 'Edge case' : 'Expected path'),
        element('span', variant.passed ? 'Passed' : 'Failed', variant.passed ? 'pass' : 'fail'));
    section.append(heading);
    if (variant.events.length) {
        const trace = element('ol', undefined, 'trace');
        trace.append(...variant.events.map(event => element('li', event)));
        section.append(trace);
    }
    const checks = element('ul', undefined, 'checks');
    for (const check of variant.checks) {
        const item = element('li');
        item.append(element('span', check.passed ? 'Pass' : 'Fail', check.passed ? 'pass' : 'fail'));
        const detail = element('div');
        detail.append(element('strong', check.label),
            element('p', `Observed ${String(check.actual)} · Expected ${String(check.expected)}`));
        item.append(detail);
        checks.append(item);
    }
    section.append(checks);
    return section;
}

function showScenario(id, focus = false) {
    const scenario = report.runs.find(run => run.id === id);
    if (!scenario) return;
    activeId = id;
    title.textContent = scenario.title;
    description.textContent = scenario.summary;
    source.href = `https://noesiis.com/reports/nous-goal-autonomy-2026-12-11#${encodeURIComponent(id)}`;
    results.replaceChildren(...scenario.variants.map(renderVariant));
    for (const button of list.querySelectorAll('button')) {
        if (button.dataset.scenario === id) button.setAttribute('aria-current', 'true');
        else button.removeAttribute('aria-current');
    }
    if (focus) title.focus();
}

function run() {
    report = runReportSimulation(seed.valueAsNumber);
    summary.textContent = `${report.passedCount} of ${report.checkCount} checks passed across ${report.variantCount} paths and ${report.runs.length} report sections. Seed ${seed.valueAsNumber}.`;
    summary.dataset.status = report.passed ? 'passed' : 'failed';
    list.replaceChildren(...report.runs.map(scenario => {
        const button = element('button', scenario.title);
        button.type = 'button';
        button.dataset.scenario = scenario.id;
        button.addEventListener('click', () => showScenario(scenario.id, true));
        const item = element('li');
        item.append(button);
        return item;
    }));
    const section = report.runs.find(scenario => scenario.id === activeId)
        ?? report.runs.find(scenario => scenario.variants.some(variant => !variant.passed))
        ?? report.runs[0];
    showScenario(section.id);
}

form.addEventListener('submit', event => {
    event.preventDefault();
    run();
});
run();
