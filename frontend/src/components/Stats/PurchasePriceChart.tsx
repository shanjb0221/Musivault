import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import type { CollectionItem } from '../../types/collection.types';
import { useCurrency } from '../../hooks/useCurrency';

export function purchaseHistory(collection: CollectionItem[], rates: Record<string, number>, currency: string) {
    if (!(rates[currency] > 0)) return [];
    const daily = new Map<string, number>();
    for (const item of collection) {
        if (item.purchasePrice == null || !item.purchaseCurrency || !Number.isFinite(item.purchasePrice)
            || item.purchasePrice < 0 || !(rates[item.purchaseCurrency] > 0)) continue;
        const date = new Date(item.addedAt);
        if (!Number.isFinite(date.getTime())) continue;
        const day = `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
        const amount = item.purchasePrice / rates[item.purchaseCurrency] * rates[currency];
        daily.set(day, (daily.get(day) || 0) + amount);
    }
    let total = 0;
    return [...daily].sort(([a],[b]) => a.localeCompare(b)).map(([date, amount]) => {
        total += amount;
        return { date, value: Math.round(total * 100) / 100 };
    });
}

export default function PurchasePriceChart({ collection }: { collection: CollectionItem[] }) {
    const { t } = useTranslation();
    const { rates, preferredCurrency, formatValue, formatCompactValue } = useCurrency();
    const data = useMemo(() => rates ? purchaseHistory(collection, rates, preferredCurrency) : [], [collection, rates, preferredCurrency]);
    if (!data.length) return null;
    const format = (value: number) => formatValue(value, preferredCurrency);
    return (
        <section className="bg-base-100 rounded-box shadow-panel p-4 md:p-6">
            <div className="mb-6">
                <h2 className="text-xl font-bold">{t('stats.purchaseEvolutionTitle')}</h2>
                <p className="text-lg font-semibold text-success">{t('stats.totalPurchasePrice')}: {format(data[data.length-1].value)}</p>
            </div>
            <div className="w-full h-[300px] md:h-[400px]">
                <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={data} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                        <defs><linearGradient id="purchase-price-gradient" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="var(--color-success)" stopOpacity={0.8} />
                            <stop offset="95%" stopColor="var(--color-success)" stopOpacity={0} />
                        </linearGradient></defs>
                        <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="var(--color-base-300)" />
                        <XAxis dataKey="date" fontSize={12} minTickGap={24} />
                        <YAxis width="auto" fontSize={12} tickFormatter={value => formatCompactValue(value, preferredCurrency)} />
                        <Tooltip contentStyle={{ backgroundColor: 'var(--color-base-200)', borderColor: 'var(--color-base-300)' }}
                            formatter={value => [format(Number(value)), t('stats.purchasePrice')]} />
                        <Area dataKey="value" type="monotone" stroke="var(--color-success)" strokeWidth={3} fill="url(#purchase-price-gradient)" dot={data.length === 1} />
                    </AreaChart>
                </ResponsiveContainer>
            </div>
        </section>
    );
}
