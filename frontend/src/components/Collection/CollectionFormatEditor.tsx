import React, { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import axios from 'axios';
import { useTranslation } from 'react-i18next';
import { toastService } from '../../utils/toast';
import type { CollectionItem } from '../../types/collection.types';
import SpecRow from '../Common/FieldRow';

interface CollectionFormatEditorProps {
    item: CollectionItem;
    onUpdated: (item: CollectionItem) => void;
}

const CollectionFormatEditor: React.FC<CollectionFormatEditorProps> = ({ item, onUpdated }) => {
    const { t } = useTranslation();
    const [formatText, setFormatText] = useState(item.format.text || '');
    const [descriptionsText, setDescriptionsText] = useState((item.format.descriptions || []).join(', '));
    const [isSaving, setIsSaving] = useState(false);

    useEffect(() => {
        setFormatText(item.format.text || '');
        setDescriptionsText((item.format.descriptions || []).join(', '));
    }, [item._id, item.format.descriptions, item.format.text]);

    const savedFormatText = item.format.text || '';
    const savedDescriptionsText = (item.format.descriptions || []).join(', ');
    const isDirty = formatText !== savedFormatText || descriptionsText !== savedDescriptionsText;

    const save = async () => {
        setIsSaving(true);
        try {
            const descriptions = descriptionsText
                .split(',')
                .map((description) => description.trim())
                .filter(Boolean);
            const { data } = await axios.put<CollectionItem>(
                `/api/collection/${item._id}`,
                { format: { text: formatText.trim(), descriptions } },
                { withCredentials: true },
            );
            onUpdated({ ...item, ...data, album: data.album || item.album });
            toastService.success(t('collection.formatDetailsSaved', 'Format details saved'));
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
                {t('collection.formatDetails', 'Format details')}
            </h3>
            <SpecRow label={t('common.format')}>
                <span className="badge badge-secondary badge-sm">{item.format.name}</span>
            </SpecRow>
            <SpecRow label={t('collection.formatText', 'Format text')}>
                <input
                    className="input input-bordered input-sm w-full"
                    value={formatText}
                    maxLength={200}
                    placeholder={t('collection.formatTextHint', 'HQCD, Slipcase')}
                    onChange={(event) => setFormatText(event.target.value)}
                />
            </SpecRow>
            <SpecRow label={t('collection.formatDescriptions', 'Format descriptions')}>
                <input
                    className="input input-bordered input-sm w-full"
                    value={descriptionsText}
                    placeholder={t('collection.formatDescriptionsHint', 'Album, Stereo, Limited Edition')}
                    onChange={(event) => setDescriptionsText(event.target.value)}
                />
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

export default CollectionFormatEditor;
