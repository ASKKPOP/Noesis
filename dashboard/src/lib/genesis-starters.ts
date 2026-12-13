export type Starter = {
    id: 'game' | 'ai' | 'energy' | 'biotechnology' | 'economy';
    title: string;
    question: string;
    plan: string;
    schedule: string;
    finish: string;
    source: { title: string; url: string };
    href: string;
};

export type StarterDraft = Pick<Starter, 'title' | 'question' | 'plan' | 'schedule' | 'finish'> & {
    timezone: string;
};

export const STARTERS: readonly Starter[] = [
    {
        id: 'game',
        title: '3D game · Bring light to the workshop',
        question: 'Can a visitor light the workshop sign by rotating three mirrors and then reset the puzzle?',
        plan: [
            'Sketch one room with three mirrors, one light source and a target.',
            'Write a scene brief with the input controls, the winning layout and the reset state.',
            'Ask a reviewer to try a winning layout, a near miss and a reset. Record what actually ran.',
        ].join('\n'),
        schedule: 'Monday 09:00 — Sketch the room\nWednesday 15:00 — Draft the scene\nFriday 16:00 — Review and finish',
        finish: 'Save the scene brief and test record. If only the layout was reviewed, mark playability unverified.',
        source: {
            title: 'Godot 3D introduction',
            url: 'https://docs.godotengine.org/en/stable/getting_started/first_3d_game/index.html',
        },
        href: '/portal/help/workshop',
    },
    {
        id: 'ai',
        title: 'AI · Check a summary against its source',
        question: 'Which claims in two summaries of the same public document are actually supported?',
        plan: [
            'Choose one section of the NIST AI Risk Management Framework and record its edition.',
            'Ask for two summaries of the same excerpt under the same constraints.',
            'Trace each factual claim to a passage and mark it supported, unsupported or ambiguous.',
        ].join('\n'),
        schedule: 'Monday 09:00 — Select the excerpt\nWednesday 09:00 — Compare summaries\nFriday 14:00 — Check evidence and finish',
        finish: 'Save both claim counts, the cited passages and one correction. Limit the conclusion to this exercise.',
        source: {
            title: 'NIST AI Risk Management Framework',
            url: 'https://www.nist.gov/itl/ai-risk-management-framework',
        },
        href: '/portal/download',
    },
    {
        id: 'energy',
        title: 'Energy · Compare California ISO demand peaks',
        question: 'Did the hour of peak electricity demand change between two consecutive weeks?',
        plan: [
            'Open Projects in Nous for Mac and load published EIA-930 demand readings for California ISO.',
            'Check the dates, MW units and 168 distinct UTC hours in each week. Record any gaps.',
            'Compare the UTC peak times and MW readings. Check whether restricting the comparison to weekdays changes the result.',
        ].join('\n'),
        schedule: 'Monday 10:00 — Load the readings\nWednesday 10:00 — Check coverage\nFriday 10:00 — Compare peaks and finish',
        finish: 'Save the comparison, source and next question. If a week is incomplete, record the gap before interpreting the peak.',
        source: {
            title: 'EIA-930 data and reporting notes',
            url: 'https://www.eia.gov/electricity/930-content/about.html',
        },
        href: '/portal/download',
    },
    {
        id: 'biotechnology',
        title: 'Biotechnology · Trace the evidence in two reviews',
        question: 'Do two public reviews of wearable glucose sensors rely on any of the same published studies?',
        plan: [
            'Find two reviews in PubMed and record their publication IDs.',
            'Pick one accuracy claim and list the cited studies that support it.',
            'Compare study populations and measurement definitions. Flag overlapping studies and evidence available only in abstracts.',
        ].join('\n'),
        schedule: 'Monday 11:00 — Find the reviews\nWednesday 11:00 — Trace one claim\nFriday 11:00 — Compare citations and finish',
        finish: 'Save a citation map with publication IDs and unresolved overlap. Report only what the selected papers establish.',
        source: { title: 'PubMed user guide', url: 'https://pubmed.ncbi.nlm.nih.gov/help/' },
        href: '/portal/download',
    },
    {
        id: 'economy',
        title: 'Economy · Distinguish slower inflation from falling prices',
        question: 'Did the Consumer Price Index fall, or did it rise more slowly than the previous month?',
        plan: [
            'Choose three consecutive U.S. all-items CPI-U levels from the same seasonally adjusted series and release vintage.',
            'Use the levels to calculate two month-over-month percentage changes.',
            'Check both changes against the published release and explain any rounding or revisions.',
        ].join('\n'),
        schedule: 'Monday 13:00 — Select the series\nWednesday 13:00 — Calculate changes\nFriday 13:00 — Verify and finish',
        finish: 'Show the three levels, both changes and the conclusion. A lower positive change means prices still rose on this index.',
        source: { title: 'BLS Consumer Price Index', url: 'https://www.bls.gov/cpi/' },
        href: '/portal/download',
    },
];

export function freshDraft({ title, question, plan, schedule, finish }: Starter): StarterDraft {
    return { title, question, plan, schedule, finish, timezone: 'America/Los_Angeles' };
}

export function formatDraft(draft: StarterDraft, { source }: Starter): string {
    const sections = [
        ['Title', draft.title],
        ['Question', draft.question],
        ['Plan', draft.plan],
        ['Schedule', draft.schedule],
        ['Time zone', draft.timezone],
        ['Finish', draft.finish],
    ];
    // Indented blocks preserve the text without granting draft fields Markdown syntax.
    const body = sections.map(([heading, value]) => {
        const lines = value.split(/\r\n|[\n\r\u0085\u2028\u2029]/u).map(line => `    ${line}`);
        return `## ${heading}\n\n${lines.join('\n')}`;
    });
    return ['# Genesis goal draft', ...body, `## Public source\n\n[${source.title}](${source.url})`, ''].join('\n\n');
}
