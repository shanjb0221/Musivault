import React, { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import axios from 'axios';
import { useTranslation } from 'react-i18next';
import { toastService } from '../../utils/toast';
import type { CollectionItem, PurchaseCurrency } from '../../types/collection.types';
import { PURCHASE_CURRENCIES } from '../../utils/purchasePrice';
import SpecRow from '../Common/FieldRow';

interface PurchasePriceEditorProps {
    item: CollectionItem;
    onUpdated: (item: CollectionItem) => void;
}

const DEFAULT_CURRENCY: PurchaseCurrency = 'CNY';

const PurchasePriceEditor: React.FC<PurchasePriceEditorProps> = ({ item, onUpdated }) => {
    const { t } = useTranslation();
    const [purchasePrice, setPurchasePrice] = useState(item.purchasePrice?.toString() || '');
    const [purchaseCurrency, setPurchaseCurrency] = useState<PurchaseCurrency>(item.purchaseCurrency || DEFAULT_CURRENCY);
    const [isSaving, setIsSaving] = useState(false);

    useEffect(() => {
        setPurchasePrice(item.purchasePrice?.toString() || '');
        setPurchaseCurrency(item.purchaseCurrency || DEFAULT_CURRENCY);
    }, [item._id, item.purchasePrice, item.purchaseCurrency]);

    const isDirty = purchasePrice !== (item.purchasePrice?.toString() || '')
        || purchaseCurrency !== (item.purchaseCurrency || DEFAULT_CURRENCY);

    const save = async () => {
        setIsSaving(true);
        try {
            const { data } = await axios.put<CollectionItem>(
                `/api/collection/${item._id}`,
                {
                    purchasePrice: purchasePrice.trim() || null,
                    purchaseCurrency: purchasePrice.trim() ? purchaseCurrency : null,
                },
                { withCredentials: true },
            );
            onUpdated({ ...item, ...data, album: data.album || item.album });
            toastService.success(t('collection.purchasePriceSaved', 'Purchase price saved'));
        } catch (error: unknown) {
            const message = axios.isAxiosError<{ message?: string }>(error) ? error.response?.data?.message : undefined;
            toastService.error(message || t('common.error', 'Unable to save changes'));
        } finally {
            setIsSaving(false);
        }
    };

    return (
        <div className="border-t border-base-300 pt-4 mt-4">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-base-content/60 mb-2">
                {t('collection.purchasePrice', 'Purchase price')}
            </h3>
            <SpecRow label={t('collection.purchasePrice', 'Purchase price')}>
                <div className="flex w-full flex-col gap-2 sm:flex-row sm:items-center">
                    <input
                        type="number"
                        min="0"
                        step="any"
                        inputMode="decimal"
                        className="input input-bordered input-sm w-full min-w-0 sm:flex-1"
                        value={purchasePrice}
                        onChange={(event) => setPurchasePrice(event.target.value)}
                    />
                    <select
                        className="select select-bordered select-sm w-full font-mono sm:w-auto"
                        value={purchaseCurrency}
                        onChange={(event) => setPurchaseCurrency(event.target.value as PurchaseCurrency)}
                        disabled={!purchasePrice.trim()}
                    >
                        {PURCHASE_CURRENCIES.map((currency) => (
                            <option key={currency} value={currency}>{currency}</option>
                        ))}
                    </select>
                </div>
            </SpecRow>
            {isDirty && (
                <div className="flex justify-end pt-2">
                    <button className="btn btn-primary btn-sm" onClick={save} disabled={isSaving}>
                        {isSaving ? <span className="loading loading-spinner loading-xs" /> : <Save size={15} />}
                        {t('common.save')}
                    </button>
                </div>
            )}
        </div>
    );
};

export default PurchasePriceEditor;
