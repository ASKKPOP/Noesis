/**
 * Portal Manager v1 — PortalManagerView component tests.
 *
 * Asserts the citizenship applications section renders with counts, links to
 * Registry and Audit log replace the duplicated DID issuance and recent-events
 * tables (ease-of-use audit §3), the view stays read-only (VOTE-05 / D-V3-36),
 * and the unauthorized / console_disabled states render distinctly.
 */
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import PortalManagerView from './PortalManagerView';
import type {
    RegistrationsResponse,
    AuditChainResponse,
} from '../../../lib/api/portal-manager';

const DATA: RegistrationsResponse = {
    grid_name: 'genesis',
    applications: [
        {
            application_id: 'a1', grid_name: 'genesis', status: 'approved',
            civic_did: 'did:civic:noesis:human:c1', reason_code: null,
            requested_at_tick: 10, decided_at_tick: 11,
            human_did_hash: 'abc123def456abc123def456abc123def456abc123def456abc123def456aaaa',
        },
        {
            application_id: 'a2', grid_name: 'genesis', status: 'rejected',
            civic_did: null, reason_code: 'oath_mismatch',
            requested_at_tick: 12, decided_at_tick: 13,
            human_did_hash: 'bbb123def456bbb123def456bbb123def456bbb123def456bbb123def456bbbb',
        },
    ],
    counts: { pending: 3, approved: 5, rejected: 2, total: 10 },
    activity: { registrations_total: 10, civic_dids_issued: 5 },
};

describe('PortalManagerView — data state', () => {
    it('renders the activity summary (registrations_total + civic_dids_issued) and links to Registry', () => {
        const { getByText, getByRole } = render(<PortalManagerView data={DATA} />);
        expect(getByText('Citizenship')).toBeTruthy();
        expect(getByText('Civic-DIDs Issued')).toBeTruthy();
        expect(getByRole('link', { name: 'Registry' }).getAttribute('href')).toBe('/system/grid/registry');
        expect(getByText('oath_mismatch')).toBeTruthy();
    });

    it('renders all three status counts', () => {
        const { getByText, getAllByText } = render(<PortalManagerView data={DATA} />);
        expect(getAllByText('Pending').length).toBeGreaterThan(0);
        expect(getAllByText('Approved').length).toBeGreaterThan(0);
        expect(getAllByText('Rejected').length).toBeGreaterThan(0);
        expect(getByText('3')).toBeTruthy();
        expect(getByText('2')).toBeTruthy();
    });

    it('is READ-ONLY: renders no action controls (VOTE-05 / D-V3-36)', () => {
        const { container } = render(<PortalManagerView data={DATA} />);
        expect(container.querySelector('button')).toBeNull();
        expect(container.querySelector('input')).toBeNull();
        expect(container.querySelector('form')).toBeNull();
        expect(container.querySelector('select')).toBeNull();
        expect(container.textContent).not.toMatch(/approve application/i);
        expect(container.textContent).not.toMatch(/reject application/i);
    });

    it('shows a DID hash, never a raw human DID', () => {
        const { container } = render(<PortalManagerView data={DATA} />);
        expect(container.textContent).not.toContain('did:noesis:human');
        expect(container.textContent).toContain('abc123de');
    });

    it('renders an empty-queue message when there are no applications', () => {
        const empty: RegistrationsResponse = {
            ...DATA, applications: [],
            counts: { pending: 0, approved: 0, rejected: 0, total: 0 },
            activity: { registrations_total: 0, civic_dids_issued: 0 },
        };
        const { getByText } = render(<PortalManagerView data={empty} />);
        expect(getByText('No citizenship applications on record.')).toBeTruthy();
    });
});

describe('PortalManagerView — gate / error states', () => {
    it('renders the no-permission notice on unauthorized', () => {
        const { getByText } = render(<PortalManagerView data={null} error="unauthorized" />);
        expect(getByText(/does not have permission/i)).toBeTruthy();
    });

    it('renders a db-unavailable notice on db_unavailable', () => {
        const { getByText } = render(<PortalManagerView data={null} error="db_unavailable" />);
        expect(getByText(/citizenship applications is not available right now/i)).toBeTruthy();
    });

    it('renders a distinct console-disabled notice on console_disabled (NOT the unauthorized copy)', () => {
        const { getByText, queryByText } = render(<PortalManagerView data={null} error="console_disabled" />);
        expect(getByText(/Portal Manager is turned off on this Grid/i)).toBeTruthy();
        expect(queryByText(/does not have permission/i)).toBeNull();
    });

    it('renders a loading state', () => {
        const { getByText } = render(<PortalManagerView data={null} loading />);
        expect(getByText(/Loading citizenship applications/i)).toBeTruthy();
    });
});

const AUDIT: AuditChainResponse = {
    integrity: { in_memory_length: 42, persisted_max_id: 42, divergence: 0, divergence_threshold: 10, healthy: true },
    recent: [
        { event_type: 'portal.registration_submitted', tick: 41 },
        { event_type: 'registry.civic_did_issued', tick: 42 },
    ],
};

describe('PortalManagerView — audit chain integrity & links (no duplicate tables)', () => {
    it('renders integrity divergence + healthy indicator and links to Audit log instead of duplicating events', () => {
        const { getByText, getByRole, getAllByText, rerender, queryByText } = render(
            <PortalManagerView data={DATA} audit={AUDIT} />,
        );
        expect(getByText('Healthy')).toBeTruthy();
        expect(getAllByText('42').length).toBeGreaterThan(0);
        expect(getByRole('link', { name: 'Open Audit log' }).getAttribute('href')).toBe('/system/grid/audit');
        expect(queryByText('Civic-DIDs issued')).toBeNull();
        expect(queryByText('portal.registration_submitted')).toBeNull();
        const AUDIT2: AuditChainResponse = {
            ...AUDIT,
            integrity: { ...AUDIT.integrity, divergence: 50, healthy: false },
        };
        rerender(<PortalManagerView data={DATA} audit={AUDIT2} />);
        expect(getByText('Diverged')).toBeTruthy();
        expect(queryByText('Healthy')).toBeNull();
    });

    it('renders the matching error copy on auditError', () => {
        const { getByText } = render(<PortalManagerView data={DATA} audit={null} auditError="unauthorized" />);
        expect(getByText(/does not have permission/i)).toBeTruthy();
    });

    it('stays READ-ONLY across the whole view (no action controls)', () => {
        const { container } = render(<PortalManagerView data={DATA} audit={AUDIT} />);
        expect(container.querySelector('button')).toBeNull();
        expect(container.querySelector('input')).toBeNull();
        expect(container.querySelector('form')).toBeNull();
        expect(container.querySelector('select')).toBeNull();
    });
});
