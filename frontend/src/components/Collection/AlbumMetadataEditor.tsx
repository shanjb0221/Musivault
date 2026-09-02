import React, { useEffect, useState } from 'react';
import { Plus, Save, Trash2, X } from 'lucide-react';
import axios from 'axios';
import { useTranslation } from 'react-i18next';
import { toastService } from '../../utils/toast';
import type { CollectionItem, Label, Track } from '../../types/collection.types';

interface AlbumMetadataEditorProps {
    item: CollectionItem;
    isOpen: boolean;
    onClose: () => void;
    onUpdated: (item: CollectionItem) => void;
}

const blankTrack = (): Track => ({ position: '', title: '', duration: '', artist: '' });
const blankLabel = (): Label => ({ name: '', catno: '' });

const AlbumMetadataEditor: React.FC<AlbumMetadataEditorProps> = ({ item, isOpen, onClose, onUpdated }) => {
    const { t } = useTranslation();
    const [title, setTitle] = useState('');
    const [artist, setArtist] = useState('');
    const [year, setYear] = useState('');
    const [stylesText, setStylesText] = useState('');
    const [tracklist, setTracklist] = useState<Track[]>([]);
    const [labels, setLabels] = useState<Label[]>([]);
    const [isSaving, setIsSaving] = useState(false);

    useEffect(() => {
        if (!isOpen) return;
        setTitle(item.album.title);
        setArtist(item.album.artist);
        setYear(item.album.year || '');
        setStylesText((item.album.styles || []).join(', '));
        setTracklist((item.album.tracklist || []).map((track) => ({ ...track })));
        setLabels((item.album.labels || []).map((label) => ({ ...label })));
    }, [isOpen, item]);

    const updateTrack = (index: number, key: keyof Track, value: string) => {
        setTracklist((tracks) => tracks.map((track, currentIndex) => currentIndex === index ? { ...track, [key]: value } : track));
    };
    const updateLabel = (index: number, key: keyof Label, value: string) => {
        setLabels((currentLabels) => currentLabels.map((label, currentIndex) => currentIndex === index ? { ...label, [key]: value } : label));
    };

    const save = async (event: React.FormEvent) => {
        event.preventDefault();
        setIsSaving(true);
        try {
            const { data } = await axios.patch<CollectionItem>(
                `/api/collection/${item._id}/album`,
                {
                    title,
                    artist,
                    year,
                    styles: stylesText.split(',').map((style) => style.trim()).filter(Boolean),
                    tracklist,
                    labels,
                },
                { withCredentials: true },
            );
            onUpdated({ ...item, ...data, album: data.album || item.album });
            toastService.success(t('album.metadataSaved', 'Release metadata saved'));
            onClose();
        } catch (error: unknown) {
            const message = axios.isAxiosError<{ message?: string }>(error) ? error.response?.data?.message : undefined;
            toastService.error(message || t('common.error', 'Unable to save changes'));
        } finally {
            setIsSaving(false);
        }
    };

    if (!isOpen) return null;

    return (
        <dialog className="modal modal-open">
            <form className="modal-box max-w-4xl" onSubmit={save}>
                <div className="flex items-start justify-between gap-4 mb-4">
                    <div>
                        <h3 className="font-bold text-lg">{t('album.editMetadata', 'Edit release metadata')}</h3>
                        <p className="text-sm text-base-content/60 mt-1">
                            {t('album.sharedMetadataNotice', 'These release details are shared with any copies of this release.')}
                        </p>
                    </div>
                    <button type="button" className="btn btn-ghost btn-sm btn-circle" onClick={onClose} aria-label={t('common.close')}>
                        <X size={18} />
                    </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="form-control">
                        <span className="label-text">{t('common.album')}</span>
                        <input className="input input-bordered" value={title} required onChange={(event) => setTitle(event.target.value)} />
                    </label>
                    <label className="form-control">
                        <span className="label-text">{t('common.artist')}</span>
                        <input className="input input-bordered" value={artist} required onChange={(event) => setArtist(event.target.value)} />
                    </label>
                    <label className="form-control">
                        <span className="label-text">{t('common.year')}</span>
                        <input className="input input-bordered" value={year} maxLength={100} onChange={(event) => setYear(event.target.value)} />
                    </label>
                    <label className="form-control">
                        <span className="label-text">{t('album.genres')}</span>
                        <input className="input input-bordered" value={stylesText} placeholder={t('album.stylesHint', 'Separate styles with commas')} onChange={(event) => setStylesText(event.target.value)} />
                    </label>
                </div>

                <section className="mt-6">
                    <div className="flex items-center justify-between mb-2">
                        <h4 className="font-semibold">{t('album.tracklist')}</h4>
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTracklist((tracks) => [...tracks, blankTrack()])}>
                            <Plus size={16} /> {t('common.add')}
                        </button>
                    </div>
                    <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                        {tracklist.map((track, index) => (
                            <div key={index} className="grid grid-cols-[5rem_minmax(0,1fr)_5rem_minmax(0,1fr)_auto] gap-2 items-center">
                                <input className="input input-bordered input-sm min-w-0" value={track.position} placeholder={t('album.position', 'Position')} onChange={(event) => updateTrack(index, 'position', event.target.value)} />
                                <input className="input input-bordered input-sm min-w-0" value={track.title} placeholder={t('common.album', 'Title')} onChange={(event) => updateTrack(index, 'title', event.target.value)} />
                                <input className="input input-bordered input-sm min-w-0" value={track.duration} placeholder={t('album.duration', 'Duration')} onChange={(event) => updateTrack(index, 'duration', event.target.value)} />
                                <input className="input input-bordered input-sm min-w-0" value={track.artist || ''} placeholder={t('common.artist')} onChange={(event) => updateTrack(index, 'artist', event.target.value)} />
                                <button type="button" className="btn btn-ghost btn-sm btn-square" onClick={() => setTracklist((tracks) => tracks.filter((_, currentIndex) => currentIndex !== index))} aria-label={t('common.delete')}>
                                    <Trash2 size={16} />
                                </button>
                            </div>
                        ))}
                    </div>
                </section>

                <section className="mt-6">
                    <div className="flex items-center justify-between mb-2">
                        <h4 className="font-semibold">{t('album.labels', 'Labels')}</h4>
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setLabels((currentLabels) => [...currentLabels, blankLabel()])}>
                            <Plus size={16} /> {t('common.add')}
                        </button>
                    </div>
                    <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                        {labels.map((label, index) => (
                            <div key={index} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-2 items-center">
                                <input className="input input-bordered input-sm min-w-0" value={label.name} placeholder={t('album.label')} onChange={(event) => updateLabel(index, 'name', event.target.value)} />
                                <input className="input input-bordered input-sm min-w-0" value={label.catno} placeholder={t('collection.catno', 'Catalog number')} onChange={(event) => updateLabel(index, 'catno', event.target.value)} />
                                <button type="button" className="btn btn-ghost btn-sm btn-square" onClick={() => setLabels((currentLabels) => currentLabels.filter((_, currentIndex) => currentIndex !== index))} aria-label={t('common.delete')}>
                                    <Trash2 size={16} />
                                </button>
                            </div>
                        ))}
                    </div>
                </section>

                <div className="modal-action">
                    <button type="button" className="btn btn-ghost" onClick={onClose}>{t('common.cancel')}</button>
                    <button type="submit" className="btn btn-primary" disabled={isSaving}>
                        {isSaving ? <span className="loading loading-spinner loading-sm" /> : <Save size={16} />}
                        {t('common.save')}
                    </button>
                </div>
            </form>
            <form method="dialog" className="modal-backdrop"><button onClick={onClose}>{t('common.close')}</button></form>
        </dialog>
    );
};

export default AlbumMetadataEditor;
