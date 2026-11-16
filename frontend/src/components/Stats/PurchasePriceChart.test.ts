import { describe, it, expect } from 'vitest';
import type { CollectionItem } from '../../types/collection.types';
import { purchaseHistory } from './PurchasePriceChart';

describe('purchase-price history after upstream Stats integration', () => {
    it('converts mixed currencies, accumulates by day, includes zero and ignores missing rates', () => {
        const item = (day: string, amount: number | null, currency: string) => ({
            addedAt: `${day}T12:00:00Z`, purchasePrice: amount, purchaseCurrency: currency,
        } as CollectionItem);
        const data = purchaseHistory([
            item('2026-10-02', 1400, 'JPY'), item('2026-10-01', 70, 'CNY'),
            item('2026-10-02', 14, 'CNY'), item('2026-10-03', 0, 'CNY'),
            item('2026-10-04', 10, 'HKD'), item('2026-10-05', null, 'CNY'),
        ], { USD: 1, CNY: 7, JPY: 140 }, 'CNY');
        expect(data).toEqual([
            { date: '2026-10-01', value: 70 }, { date: '2026-10-02', value: 154 }, { date: '2026-10-03', value: 154 },
        ]);
        expect(purchaseHistory([item('2026-10-01', 100, 'CNY')], { CNY: 7 }, 'HKD')).toEqual([]);
    });
});
