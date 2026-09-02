import type { PurchaseCurrency } from '../types/collection.types';

export const PURCHASE_CURRENCIES: PurchaseCurrency[] = ['CNY', 'HKD', 'JPY', 'USD', 'EUR', 'GBP', 'CAD', 'AUD', 'CHF', 'KRW', 'TWD', 'SGD'];

export function formatPurchasePrice(price: number, currency: PurchaseCurrency): string {
    try {
        return new Intl.NumberFormat(undefined, {
            style: 'currency',
            currency,
            minimumFractionDigits: 0,
            maximumFractionDigits: 2,
        }).format(price);
    } catch {
        return `${currency} ${price.toFixed(2)}`;
    }
}
