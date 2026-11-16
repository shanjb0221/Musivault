import React, { useEffect, useState } from 'react';
import { Save, ScanBarcode } from 'lucide-react';
import axios from 'axios';
import { useTranslation } from 'react-i18next';
import { toastService } from '../../utils/toast';
import type { CollectionItem } from '../../types/collection.types';
import SpecRow from '../Common/FieldRow';
import BarcodeScannerModal from '../Modal/BarcodeScannerModal';

interface CollectionIdentifiersEditorProps {
    item: CollectionItem;
    onUpdated: (item: CollectionItem) => void;
}

const CollectionIdentifiersEditor: React.FC<CollectionIdentifiersEditorProps> = ({ item, onUpdated }) => {
    const { t } = useTranslation();
    const [catno, setCatno] = useState(item.catno || '');
    const [isbn, setIsbn] = useState(item.isbn || '');
    const [isSaving, setIsSaving] = useState(false);
    const [isScannerOpen, setIsScannerOpen] = useState(false);

    useEffect(() => {
        setCatno(item.catno || '');
        setIsbn(item.isbn || '');
    }, [item._id, item.catno, item.isbn]);

    const isDirty = catno !== (item.catno || '') || isbn !== (item.isbn || '');

    const save = async () => {
        setIsSaving(true);
        try {
            const { data } = await axios.put<CollectionItem>(
                `/api/collection/${item._id}`,
                { catno, isbn },
                { withCredentials: true },
            );
            onUpdated({ ...item, ...data, album: data.album || item.album });
            toastService.success(t('collection.identifiersSaved', 'Copy identifiers saved'));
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
                {t('collection.copyIdentifiers', 'Copy identifiers')}
            </h3>
            <SpecRow label={t('collection.catno', 'Catalog number')}>
                <input
                    className="input input-bordered input-sm w-full"
                    value={catno}
                    maxLength={100}
                    onChange={(event) => setCatno(event.target.value)}
                />
            </SpecRow>
            <SpecRow label="ISBN">
                <div className="join w-full">
                    <input
                        className="input input-bordered input-sm join-item min-w-0 flex-1"
                        value={isbn}
                        maxLength={32}
                        onChange={(event) => setIsbn(event.target.value)}
                    />
                    <button
                        type="button"
                        className="btn btn-outline btn-sm join-item"
                        onClick={() => setIsScannerOpen(true)}
                        title={t('collection.scanIsbn', 'Scan ISBN')}
                        aria-label={t('collection.scanIsbn', 'Scan ISBN')}
                    >
                        <ScanBarcode size={16} />
                    </button>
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
            <BarcodeScannerModal
                isOpen={isScannerOpen}
                onClose={() => setIsScannerOpen(false)}
                onScanSuccess={setIsbn}
            />
        </div>
    );
};

export default CollectionIdentifiersEditor;
