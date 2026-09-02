import React, { useEffect, useRef, useState } from 'react';
import { Image, RotateCcw, Upload, X } from 'lucide-react';
import axios from 'axios';
import { useTranslation } from 'react-i18next';
import { toastService } from '../../utils/toast';
import type { CollectionItem } from '../../types/collection.types';
import { getImageUrl } from '../../utils/imageUrl';

interface DiscogsImage {
    type: string;
    url: string;
    thumbnailUrl: string;
}

interface DiscogsReleaseDetails {
    images: DiscogsImage[];
}

interface CoverEditorModalProps {
    item: CollectionItem;
    isOpen: boolean;
    onClose: () => void;
    onUpdated: (item: CollectionItem) => void;
}

const CoverEditorModal: React.FC<CoverEditorModalProps> = ({ item, isOpen, onClose, onUpdated }) => {
    const { t } = useTranslation();
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [images, setImages] = useState<DiscogsImage[]>([]);
    const [isLoadingImages, setIsLoadingImages] = useState(false);
    const [isSaving, setIsSaving] = useState(false);

    useEffect(() => {
        if (!isOpen || !item.album.discogsId) {
            setImages([]);
            return;
        }

        let active = true;
        setIsLoadingImages(true);
        axios.get<DiscogsReleaseDetails>(`/api/discogs/release/${item.album.discogsId}`, { withCredentials: true })
            .then((response) => {
                if (active) setImages(response.data.images || []);
            })
            .catch(() => {
                if (active) toastService.error(t('album.coverImagesError', 'Unable to load Discogs images'));
            })
            .finally(() => {
                if (active) setIsLoadingImages(false);
            });

        return () => { active = false; };
    }, [isOpen, item.album.discogsId, t]);

    const update = (nextItem: CollectionItem) => {
        onUpdated({ ...item, ...nextItem, album: nextItem.album || item.album });
        onClose();
    };

    const selectDiscogsImage = async (url: string) => {
        setIsSaving(true);
        try {
            const { data } = await axios.post<CollectionItem>(
                `/api/collection/${item._id}/cover/discogs`,
                { url },
                { withCredentials: true },
            );
            update(data);
            toastService.success(t('album.coverSaved', 'Cover updated'));
        } catch (error: unknown) {
            const message = axios.isAxiosError<{ message?: string }>(error) ? error.response?.data?.message : undefined;
            toastService.error(message || t('common.error', 'Unable to save changes'));
        } finally {
            setIsSaving(false);
        }
    };

    const uploadCover = async (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (!file) return;

        setIsSaving(true);
        try {
            const formData = new FormData();
            formData.append('cover', file);
            const { data } = await axios.post<CollectionItem>(
                `/api/collection/${item._id}/cover/upload`,
                formData,
                { withCredentials: true, headers: { 'Content-Type': 'multipart/form-data' } },
            );
            update(data);
            toastService.success(t('album.coverSaved', 'Cover updated'));
        } catch (error: unknown) {
            const message = axios.isAxiosError<{ message?: string }>(error) ? error.response?.data?.message : undefined;
            toastService.error(message || t('common.error', 'Unable to upload the cover'));
        } finally {
            setIsSaving(false);
            if (fileInputRef.current) fileInputRef.current.value = '';
        }
    };

    const clearCover = async () => {
        setIsSaving(true);
        try {
            const { data } = await axios.delete<CollectionItem>(`/api/collection/${item._id}/cover`, { withCredentials: true });
            update(data);
            toastService.success(t('album.coverRestored', 'Default cover restored'));
        } catch (error: unknown) {
            const message = axios.isAxiosError<{ message?: string }>(error) ? error.response?.data?.message : undefined;
            toastService.error(message || t('common.error', 'Unable to restore the default cover'));
        } finally {
            setIsSaving(false);
        }
    };

    if (!isOpen) return null;

    return (
        <dialog className="modal modal-open">
            <div className="modal-box max-w-3xl">
                <div className="flex items-center justify-between gap-4 mb-4">
                    <h3 className="font-bold text-lg">{t('album.editCover', 'Edit cover')}</h3>
                    <button className="btn btn-ghost btn-sm btn-circle" onClick={onClose} aria-label={t('common.close')}>
                        <X size={18} />
                    </button>
                </div>

                <input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={uploadCover} />
                <div className="flex flex-wrap gap-2 mb-5">
                    <button className="btn btn-outline btn-sm" onClick={() => fileInputRef.current?.click()} disabled={isSaving}>
                        <Upload size={16} /> {t('album.uploadCover', 'Upload image')}
                    </button>
                    {item.coverOverride && (
                        <button className="btn btn-ghost btn-sm" onClick={clearCover} disabled={isSaving}>
                            <RotateCcw size={16} /> {t('album.restoreCover', 'Restore default')}
                        </button>
                    )}
                </div>

                {item.album.discogsId && (
                    <section>
                        <h4 className="text-sm font-semibold mb-2">{t('album.discogsImages', 'Discogs images')}</h4>
                        {isLoadingImages ? (
                            <div className="flex justify-center py-12"><span className="loading loading-spinner loading-md" /></div>
                        ) : images.length > 0 ? (
                            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                                {images.map((image) => {
                                    const selected = item.coverOverride?.source === 'discogs' && item.coverOverride.url === image.url;
                                    return (
                                        <button
                                            key={image.url}
                                            className={`relative aspect-square border-2 ${selected ? 'border-primary' : 'border-transparent hover:border-base-content/40'}`}
                                            onClick={() => selectDiscogsImage(image.url)}
                                            disabled={isSaving}
                                            title={image.type}
                                        >
                                            <img src={getImageUrl(image.thumbnailUrl)} alt="" className="w-full h-full object-cover" />
                                        </button>
                                    );
                                })}
                            </div>
                        ) : (
                            <div className="flex items-center gap-2 text-sm text-base-content/60 py-6">
                                <Image size={18} /> {t('album.noDiscogsImages', 'No additional Discogs images are available.')}
                            </div>
                        )}
                    </section>
                )}
                <p className="text-xs text-base-content/60 mt-5">{t('album.coverUploadHint', 'JPEG, PNG, or WebP up to 5 MB')}</p>
            </div>
            <form method="dialog" className="modal-backdrop"><button onClick={onClose}>{t('common.close')}</button></form>
        </dialog>
    );
};

export default CoverEditorModal;
