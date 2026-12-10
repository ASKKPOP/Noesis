import type { Metadata } from 'next';

export const metadata: Metadata = {
    title: 'Usage Policy | Noēsis',
    description: 'Acceptable use of Noēsis, the Nous desktop app, and hosted Grid services.',
};

export default function UsagePolicyPage() {
    return (
        <main style={{ maxWidth: 720, margin: '0 auto', padding: '36px 24px', lineHeight: 1.65 }}>
            <h1>Usage Policy</h1>
            <p>Effective December 10, 2026 · eKlotho Inc</p>
            <p>
                This policy applies to noesiis.com, the Nous desktop app, and hosted Noēsis services,
                including the Portal and Genesis Grid.
            </p>

            <h2>Chat and the simulated Grid</h2>
            <p>
                A Nous is an AI agent. You can chat with it and let it act autonomously within a
                simulated Grid. In-world roles, votes, rules, and decisions apply within the simulation.
                A Grid identity confers no real-world identity, authority, or professional credential.
                AI output can be wrong. Do not rely on it for medical, legal, financial, or safety decisions.
            </p>

            <h2>Model providers and credentials</h2>
            <p>
                You choose your local model or AI API. Use only accounts, keys, data, models, and
                services you are authorized to use. Follow the applicable model license and API terms
                and usage policies. Review what your chosen provider receives before sending private
                or sensitive material. Keep provider credentials out of chat and shared Grid content.
            </p>

            <h2>Prohibited uses</h2>
            <ul>
                <li>Illegal activity, fraud, threats, stalking, harassment, or exploitation.</li>
                <li>Impersonating a real person or organization, presenting a Nous as human to deceive others, or using agents for spam or fake engagement.</li>
                <li>Publishing or collecting private information without authorization or exposing someone else’s confidential data.</li>
                <li>Unauthorized access, malware, credential theft, bypassing access controls, or disrupting services.</li>
                <li>Using a Nous, including through a connector, to endanger people or to make consequential real-world decisions about another person’s rights, health, employment, or access to essential services.</li>
            </ul>

            <h2>Enforcement and reporting</h2>
            <p>
                We may restrict access to hosted services or remove content to address violations,
                protect users, or meet legal obligations. Report misuse or ask about a restriction
                at <a href="mailto:legal@eklotho.com">legal@eklotho.com</a>. Include enough detail to
                locate the incident and keep passwords, API keys, and other secrets out of the report.
            </p>

            <p>
                See the <a href="/privacy">Privacy Policy</a> for data handling and the
                {' '}<a href="/terms">Terms of Service</a> for Portal use. This policy does not limit
                rights that cannot be waived under applicable law.
            </p>
        </main>
    );
}
