import { fireEvent, render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import ConfirmAddModal from './ConfirmAddModal';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('./BarcodeScannerModal', () => ({ default: () => null }));
vi.mock('../Price/ReleasePrice', () => ({ default: () => null }));

describe('Discogs copy identifiers in the add dialog', () => {
    it('prefills identifiers and submits user edits together with the selected conditions', () => {
        const onConfirm = vi.fn();
        render(<ConfirmAddModal isOpen albumTitle="Release" format={{ name: 'CD', text: 'HQCD', descriptions: ['Album'] }}
            initialIdentifiers={{ catno: 'TEST-1', isbn: '4988000000000' }}
            price={null} isPriceLoading={false} conditionGradingEnabled onConfirm={onConfirm} onCancel={vi.fn()} />);
        fireEvent.change(screen.getByDisplayValue('TEST-1'), { target: { value: 'COPY-2' } });
        fireEvent.change(screen.getByDisplayValue('4988000000000'), { target: { value: '1234567890123' } });
        fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'NM' } });
        fireEvent.click(screen.getByText('versions.confirmAddYes'));
        expect(onConfirm).toHaveBeenCalledWith('NM', null, { catno: 'COPY-2', isbn: '1234567890123' });
    });
});
