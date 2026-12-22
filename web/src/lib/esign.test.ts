import { describe, expect, it } from 'vitest';
import { esignLabel } from './esign';

describe('esignLabel', () => {
    it('shows nothing before a link is sent', () => {
        expect(esignLabel(null)).toBeNull();
        expect(esignLabel({ state: 'none' })).toBeNull();
    });
    it('names each state for staff', () => {
        expect(esignLabel({ state: 'waiting', sent_at: '2026-12-22T09:00:00Z', sent_by: 'Aisha' })).toMatchObject({ title: 'Waiting for signature', tone: 'wait' });
        expect(esignLabel({ state: 'waiting', sent_by: 'Aisha', sent_at: '2026-12-22T09:00:00Z' })!.sub).toMatch(/by Aisha$/);
        expect(esignLabel({ state: 'signed', signer_name: 'Mohammed', signed_at: '2026-12-22T10:32:00Z' })).toMatchObject({ title: 'Signed online', tone: 'ok' });
        expect(esignLabel({ state: 'signed', signer_name: 'Mohammed', signed_at: '2026-12-22T10:32:00Z' })!.sub).toMatch(/Mohammed$/);
        expect(esignLabel({ state: 'changed' })).toMatchObject({ title: 'Changed after signing', tone: 'bad' });
        expect(esignLabel({ state: 'ended' })).toMatchObject({ title: 'Link ended', tone: 'grey' });
    });
});
