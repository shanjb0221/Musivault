import React, { useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { useTranslation } from 'react-i18next';
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { useCollectionData } from '../hooks/collection/useCollectionData';
import { useCollectionStats } from '../hooks/collection/useCollectionStats';
import CollectionStats from '../components/Collection/CollectionStats';
import { getItemValue, type CollectionItem } from '../types/collection.types';
import { useCurrency } from '../hooks/useCurrency';

interface CollectionSyncInfo {
    nextAutoSyncAt: string | null;
    lastSyncedAt: string | null;
    ttlHours: number;
}

interface ValuePoint {
    date: string;
    value: number;
}

interface EvolutionChartProps {
    data: ValuePoint[];
    gradientId: string;
    color: string;
    formatAmount: (value: number) => string;
    valueLabel: string;
    dateLabel: string;
}

const buildCumulativeSeries = (
    collection: CollectionItem[],
    getAmount: (item: CollectionItem) => number | null,
): ValuePoint[] => {
    const dailyTotals: Record<string, number> = {};
    const sorted = [...collection].sort(
        (a, b) => new Date(a.addedAt).getTime() - new Date(b.addedAt).getTime(),
    );

    for (const item of sorted) {
        const amount = getAmount(item);
        if (amount === null || !Number.isFinite(amount)) continue;

        const date = new Date(item.addedAt);
        const dateKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
        dailyTotals[dateKey] = (dailyTotals[dateKey] || 0) + amount;
    }

    let cumulative = 0;
    return Object.entries(dailyTotals)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, dailyValue]) => {
            cumulative += dailyValue;
            return { date, value: Math.round(cumulative * 100) / 100 };
        });
};

const EvolutionChart: React.FC<EvolutionChartProps> = ({
    data,
    gradientId,
    color,
    formatAmount,
    valueLabel,
    dateLabel,
}) => (
    <div className="w-full h-[300px] md:h-[360px]">
        <ResponsiveContainer width="100%" height="100%">
            <AreaChart
                data={data}
                margin={{ top: 10, right: 10, left: 0, bottom: 0 }}
            >
                <defs>
                    <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor={color} stopOpacity={0.8} />
                        <stop offset="95%" stopColor={color} stopOpacity={0} />
                    </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="oklch(var(--bc) / 0.1)" vertical={false} />
                <XAxis
                    dataKey="date"
                    stroke="oklch(var(--bc) / 0.5)"
                    fontSize={12}
                    tickMargin={10}
                    tickFormatter={(value) => {
                        const date = new Date(value);
                        return `${date.getMonth() + 1}/${date.getDate()}/${date.getFullYear().toString().slice(2)}`;
                    }}
                />
                <YAxis
                    stroke="oklch(var(--bc) / 0.5)"
                    fontSize={12}
                    tickFormatter={formatAmount}
                />
                <Tooltip
                    contentStyle={{
                        backgroundColor: 'oklch(var(--b2))',
                        borderColor: 'oklch(var(--b3))',
                        borderRadius: '0.5rem',
                        color: 'oklch(var(--bc))',
                    }}
                    itemStyle={{ color }}
                    formatter={(value) => {
                        const numericValue = typeof value === 'number' ? value : Number(value);
                        return [formatAmount(Number.isFinite(numericValue) ? numericValue : 0), valueLabel];
                    }}
                    labelFormatter={(label) => `${dateLabel}: ${label}`}
                />
                <Area
                    type="monotone"
                    dataKey="value"
                    stroke={color}
                    strokeWidth={3}
                    fillOpacity={1}
                    fill={`url(#${gradientId})`}
                />
            </AreaChart>
        </ResponsiveContainer>
    </div>
);

const StatsPage: React.FC = () => {
    const { t, i18n } = useTranslation();
    const { collection, isLoading } = useCollectionData();
    const stats = useCollectionStats(collection);
    const [syncInfo, setSyncInfo] = useState<CollectionSyncInfo | null>(null);
    const { formatValue, getValue, preferredCurrency, rates } = useCurrency();

    useEffect(() => {
        const loadSyncInfo = async () => {
            try {
                const { data } = await axios.get<CollectionSyncInfo>('/api/collection/sync-info', {
                    withCredentials: true,
                });
                setSyncInfo(data);
            } catch (error) {
                console.error('Failed to load collection sync info:', error);
                setSyncInfo(null);
            }
        };

        if (collection.length > 0) {
            loadSyncInfo();
        } else {
            setSyncInfo(null);
        }
    }, [collection]);

    const formatDateTime = (value: string) => {
        return new Date(value).toLocaleString(i18n.language, {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
        });
    };

    const chartData = useMemo(() => {
        if (!collection || collection.length === 0) return [];
        return buildCumulativeSeries(collection, getItemValue);
    }, [collection]);

    const purchaseChartData = useMemo(() => {
        if (!collection.length || !rates) return [];

        return buildCumulativeSeries(collection, (item) => {
            if (item.purchasePrice === null || item.purchasePrice === undefined || !item.purchaseCurrency) {
                return null;
            }
            if (!rates[item.purchaseCurrency]) return null;
            return getValue(item.purchasePrice, item.purchaseCurrency);
        });
    }, [collection, getValue, rates]);

    const purchaseTotal = purchaseChartData.length > 0
        ? purchaseChartData[purchaseChartData.length - 1].value
        : 0;
    const formatPurchaseValue = (value: number) => formatValue(value, preferredCurrency);

    if (isLoading && collection.length === 0) {
        return (
            <div className="flex justify-center items-center min-h-screen">
                <span className="loading loading-spinner loading-lg text-primary"></span>
            </div>
        );
    }

    return (
        <div className="p-2 md:p-4 max-w-7xl mx-auto space-y-6">
            {/* Page Header */}
            <div className="mb-6">
                <h1 className="text-3xl font-bold">{t('nav.stats', 'Stats')}</h1>
                <p className="text-base-content/60 mt-2">{t('stats.subtitle')}</p>
            </div>

            <CollectionStats stats={stats} desktopExpanded />

            {(chartData.length > 0 || purchaseChartData.length > 0) && (
                <div className="grid grid-cols-1 gap-6">
                    {chartData.length > 0 && (
                        <div className="bg-base-100 rounded-box shadow-lg p-4 md:p-6 min-w-0">
                            <div className="mb-6 flex flex-col gap-1">
                                <h2 className="text-xl font-bold">{t('stats.evolutionTitle')}</h2>
                                <p className="text-lg font-semibold text-warning">
                                    {t('stats.totalValue')}: {stats.totalValue > 0 ? formatValue(stats.totalValue) : '—'}
                                </p>
                                <p className="text-sm text-base-content/70">
                                    {t('stats.nextAutoSync')}: {syncInfo?.nextAutoSyncAt
                                        ? formatDateTime(syncInfo.nextAutoSyncAt)
                                        : t('stats.noAutoSyncScheduled')}
                                </p>
                            </div>
                            <EvolutionChart
                                data={chartData}
                                gradientId="collection-value-gradient"
                                color="oklch(var(--p))"
                                formatAmount={formatValue}
                                valueLabel={t('stats.value')}
                                dateLabel={t('stats.chartDateLabel')}
                            />
                        </div>
                    )}
                    {purchaseChartData.length > 0 && (
                        <div className="bg-base-100 rounded-box shadow-lg p-4 md:p-6 min-w-0">
                            <div className="mb-6 flex flex-col gap-1">
                                <h2 className="text-xl font-bold">{t('stats.purchaseEvolutionTitle')}</h2>
                                <p className="text-lg font-semibold text-success">
                                    {t('stats.totalPurchasePrice')}: {formatPurchaseValue(purchaseTotal)}
                                </p>
                            </div>
                            <EvolutionChart
                                data={purchaseChartData}
                                gradientId="purchase-price-gradient"
                                color="oklch(var(--su))"
                                formatAmount={formatPurchaseValue}
                                valueLabel={t('stats.purchasePrice')}
                                dateLabel={t('stats.chartDateLabel')}
                            />
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};

export default StatsPage;
