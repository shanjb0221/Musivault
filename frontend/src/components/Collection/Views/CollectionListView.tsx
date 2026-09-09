import React from 'react';
import { useTranslation } from 'react-i18next';
import type { CollectionItem } from '../../../types/collection.types';
import { getItemValue } from '../../../types/collection.types';
import { getImageUrl } from '../../../utils/imageUrl';
import { getCollectionItemCover } from '../../../utils/collectionCover';
import FormatVerificationBadge from '../FormatVerificationBadge';
import FormatColorBadge from '../FormatColorBadge';
import { useCurrency } from '../../../hooks/useCurrency';
import { formatPurchasePrice } from '../../../utils/purchasePrice';

interface CollectionListViewProps {
    groupedItems: Record<string, CollectionItem[]>;
    onItemClick: (item: CollectionItem) => void;
}

const CollectionListView: React.FC<CollectionListViewProps> = ({
    groupedItems,
    onItemClick
}) => {
    const { t } = useTranslation();
    const { formatValue } = useCurrency();

    return (
        <div className="space-y-10">
            {Object.entries(groupedItems).map(([artist, items]) => (
                <div key={artist}>
                    <h2 className="text-2xl font-bold mb-4 pb-2 border-b-2 border-primary/50">
                        {artist}
                    </h2>
                    <div className="overflow-x-auto">
                        <table className="table w-full">
                            <thead>
                                <tr>
                                    <th>{t('album.cover')}</th>
                                    <th>{t('common.album')}</th>
                                    <th>{t('common.format')}</th>
                                    <th>{t('collection.catno', 'Catalog number')}</th>
                                    <th>{t('common.year')}</th>
                                    <th>{t('collection.purchasePrice', 'Purchase price')}</th>
                                    <th>{t('stats.value')}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {items.map((item) => (
                                    <tr
                                        key={item._id}
                                        onClick={() => onItemClick(item)}
                                        className="hover cursor-pointer"
                                    >
                                        <td>
                                            <div className="avatar">
                                                <div className="w-12 h-12 rounded-lg">
                                                    <img
                                                        src={getImageUrl(getCollectionItemCover(item))}
                                                        alt={item.album.title}
                                                        loading="lazy"
                                                    />
                                                </div>
                                            </div>
                                        </td>
                                        <td>
                                            <div className="font-bold">{item.album.title}</div>
                                        </td>
                                        <td>
                                            <div className="flex items-center gap-2">
                                                <div className="font-semibold">{item.format.name}</div>
                                                <FormatVerificationBadge verification={item.formatVerification} />
                                            </div>
                                            {item.format.text && item.format.text !== item.format.name && (
                                                <div className="mt-1">
                                                    <FormatColorBadge
                                                        text={item.format.text}
                                                        className="text-xs min-h-5 py-0.5"
                                                        title={item.format.text}
                                                    />
                                                </div>
                                            )}
                                        </td>
                                        <td>
                                            {item.catno ? (
                                                <span className="font-mono text-sm break-all">{item.catno}</span>
                                            ) : (
                                                <span className="text-base-content/30">—</span>
                                            )}
                                        </td>
                                        <td>
                                            {item.album.year ? (
                                                <span className="badge badge-ghost badge-sm font-mono">{item.album.year}</span>
                                            ) : (
                                                <span className="text-base-content/30">{t('common.na')}</span>
                                            )}
                                        </td>
                                        <td>
                                            {item.purchasePrice !== null && item.purchasePrice !== undefined && item.purchaseCurrency ? (
                                                <span className="font-semibold whitespace-nowrap">{formatPurchasePrice(item.purchasePrice, item.purchaseCurrency)}</span>
                                            ) : (
                                                <span className="text-base-content/30">—</span>
                                            )}
                                        </td>
                                        <td>
                                            {(() => {
                                                const val = getItemValue(item);
                                                return val > 0 ? (
                                                    <span className="font-semibold text-warning">
                                                        {formatValue(val, item.priceCache?.currency || 'USD')}
                                                    </span>
                                                ) : (
                                                    <span className="text-base-content/30">—</span>
                                                );
                                            })()}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            ))}
        </div>
    );
};

export default CollectionListView;
