import { describe, expect, it } from 'vitest';
import React from 'react';
import { render } from '@testing-library/react';
import ConversationPane from './ConversationPane';

describe('ConversationPane', () => {
    it('renders without crashing when no Nous selected', () => {
        const { container } = render(
            <ConversationPane
                selectedNousId={null}
                messages={[]}
                isLoading={false}
                error={null}
                onSend={() => undefined}
            />,
        );
        expect(container).toBeDefined();
    });
    it('has a send button and no tip button when a Nous is selected (D-MONEY-01: the Portal sends no tips)', () => {
        // jsdom has no scrollIntoView; MessageList calls it on mount.
        Element.prototype.scrollIntoView = () => undefined;
        const { queryByLabelText } = render(
            <ConversationPane
                selectedNousId="sophia"
                messages={[]}
                isLoading={false}
                error={null}
                onSend={() => undefined}
                repliesOpen
            />,
        );
        expect(queryByLabelText('Send message')).not.toBeNull();
        expect(queryByLabelText('Send tip')).toBeNull();
    });
});
