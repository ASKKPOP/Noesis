import { runContinuityCases } from './nous-continuity-sandbox.mjs';

const form = document.getElementById('run-form');
const seedInput = document.getElementById('seed');
const status = document.getElementById('run-status');
const results = document.getElementById('case-results');

function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
}

function renderCase(result) {
    const entry = element('li', undefined, 'case');
    const heading = element('div', undefined, 'case-heading');
    heading.append(element('h3', result.title),
        element('span', result.passed ? 'Pass' : 'Fail', result.passed ? 'pass' : 'fail'));
    const disclosure = element('details');
    const summary = element('summary', 'Virtual tick trace');
    summary.setAttribute('aria-label', `Virtual tick trace for ${result.title}`);
    const trace = element('ol', undefined, 'trace');
    trace.append(...result.trace.map(event => element('li', event)));
    disclosure.append(summary, trace);
    entry.append(heading, element('p', result.detail), disclosure);
    return entry;
}

function run() {
    const profile = new FormData(form).get('profile');
    const seed = seedInput.valueAsNumber;
    const cases = runContinuityCases({ seed, profile });
    const passed = cases.filter(result => result.passed).length;
    const label = profile === 'recovery' ? 'Recovery scheduler' : 'Faulty pending-only scheduler';
    results.replaceChildren(...cases.map(renderCase));
    status.dataset.result = passed === cases.length ? 'passed' : 'failed';
    status.textContent = `${label}. ${passed} of ${cases.length} cases passed. Seed ${seed}.`;
}

form.addEventListener('submit', event => {
    event.preventDefault();
    run();
});
run();
