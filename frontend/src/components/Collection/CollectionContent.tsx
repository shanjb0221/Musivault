import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import axios from 'axios';
import CollectionFilters from '../Collection/CollectionFilters';
import CollectionTableView from '../Collection/Views/CollectionTableView';
import CollectionGridView from '../Collection/Views/CollectionGridView';
import CollectionListView from '../Collection/Views/CollectionListView';
import TracksView from '../Collection/Views/TracksView';
import PublicAlbumModal from '../Modal/PublicAlbumModal';
import { useCollectionFilters } from '../../hooks/collection/useCollectionFilters';
import { useCollectionSort } from '../../hooks/collection/useCollectionSort';
import { useCollectionStats } from '../../hooks/collection/useCollectionStats';
import type { CollectionItem, LayoutType } from '../../types/collection.types';
import type { CustomFieldDefinition } from '../../types/customFields.types';
import { normalizeCustomFieldValues } from '../../types/customFields.types';
import { hasActiveFormatVerificationIssue } from '../../utils/formatVerification';

const SEARCH_STORAGE_KEY = 'musivault_collection_search';
const LAYOUT_STORAGE_KEY = 'musivault_collection_layout';
const VIEW_MODE_STORAGE_KEY = 'musivault_collection_view_mode';
const COLLECTION_SCROLL_KEY = 'musivault_collection_scroll_y';
const GRID_GROUP_STORAGE_KEY = 'musivault_collection_grid_group';

type ViewMode = 'albums' | 'tracks';
type GridGroupBy = 'artist' | `custom:${string}`;

interface CollectionContentProps {
    collection: CollectionItem[];
    isLoading: boolean;
    readOnly?: boolean;
    onDelete?: (itemId: string) => Promise<void>;
    isDeleting?: boolean;
}

const CollectionContent: React.FC<CollectionContentProps> = ({
    collection,
    isLoading,
    readOnly = false,
}) => {
    const navigate = useNavigate();
    const { t } = useTranslation();

    // Detect mobile device and set default layout accordingly
    const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
    const getInitialLayout = (): LayoutType => {
        if (readOnly) return isMobile ? 'grid' : 'table';
        const stored = sessionStorage.getItem(LAYOUT_STORAGE_KEY);
        if (stored && ['grid', 'list', 'table'].includes(stored)) {
            return stored as LayoutType;
        }
        return isMobile ? 'grid' : 'table';
    };

    const [layout, setLayout] = useState<LayoutType>(getInitialLayout);
    const [searchTerm, setSearchTerm] = useState(() =>
        readOnly ? '' : (sessionStorage.getItem(SEARCH_STORAGE_KEY) || '')
    );
    const [selectedItem, setSelectedItem] = useState<CollectionItem | null>(null);
    const deferredSearchTerm = useDeferredValue(searchTerm);
    const [viewMode, setViewMode] = useState<ViewMode>(() => {
        if (readOnly) return 'albums';
        const stored = sessionStorage.getItem(VIEW_MODE_STORAGE_KEY);
        return (stored === 'albums' || stored === 'tracks') ? stored : 'albums';
    });
    const [customFields, setCustomFields] = useState<CustomFieldDefinition[]>([]);
    const [customFieldsLoaded, setCustomFieldsLoaded] = useState(readOnly);
    const [groupBy, setGroupBy] = useState<GridGroupBy>(() => {
        if (readOnly) return 'artist';
        const stored = sessionStorage.getItem(GRID_GROUP_STORAGE_KEY);
        return stored?.startsWith('custom:') || stored === 'artist' ? stored as GridGroupBy : 'artist';
    });

    // Persist layout preference (only for authenticated users)
    useEffect(() => {
        if (!readOnly) {
            sessionStorage.setItem(LAYOUT_STORAGE_KEY, layout);
        }
    }, [layout, readOnly]);

    // Persist search term (only for authenticated users)
    useEffect(() => {
        if (!readOnly) {
            sessionStorage.setItem(SEARCH_STORAGE_KEY, searchTerm);
        }
    }, [searchTerm, readOnly]);

    // Persist view mode (only for authenticated users)
    useEffect(() => {
        if (!readOnly) {
            sessionStorage.setItem(VIEW_MODE_STORAGE_KEY, viewMode);
        }
    }, [viewMode, readOnly]);

    useEffect(() => {
        if (readOnly) return;
        axios.get<CustomFieldDefinition[]>('/api/custom-fields', { withCredentials: true })
            .then((response) => setCustomFields(response.data))
            .catch((error) => console.error('Failed to load custom fields for grouping:', error))
            .finally(() => setCustomFieldsLoaded(true));
    }, [readOnly]);

    const groupableFields = useMemo(
        () => customFields.filter((field) => field.type === 'text'),
        [customFields],
    );

    useEffect(() => {
        if (readOnly || !customFieldsLoaded) return;
        if (groupBy !== 'artist' && !groupableFields.some((field) => `custom:${field._id}` === groupBy)) {
            setGroupBy('artist');
        }
    }, [customFieldsLoaded, groupBy, groupableFields, readOnly]);

    useEffect(() => {
        if (!readOnly) {
            sessionStorage.setItem(GRID_GROUP_STORAGE_KEY, groupBy);
        }
    }, [groupBy, readOnly]);

    // Custom hooks
    const { filters, setFilters, filteredCollection, groupedByArtist, clearFilters } = useCollectionFilters(collection, deferredSearchTerm);
    const { handleSort, getSortIcon, sortedCollection, resetSort } = useCollectionSort(filteredCollection);
    const stats = useCollectionStats(collection);
    const issueCount = useMemo(
        () => collection.reduce((count, item) => count + (hasActiveFormatVerificationIssue(item.formatVerification) ? 1 : 0), 0),
        [collection]
    );
    const groupedItems = useMemo(() => {
        if (groupBy === 'artist') return groupedByArtist;

        const fieldId = groupBy.slice('custom:'.length);
        const unassignedGroup = t('collection.unsetGroup', 'Unassigned');
        const grouped = filteredCollection.reduce((groups, item) => {
            const value = normalizeCustomFieldValues(item.customFields)[fieldId]?.trim() || unassignedGroup;
            (groups[value] ||= []).push(item);
            return groups;
        }, Object.create(null) as Record<string, CollectionItem[]>);

        return Object.fromEntries(
            Object.entries(grouped)
                .sort(([a], [b]) => {
                    if (a === unassignedGroup) return -1;
                    if (b === unassignedGroup) return 1;
                    return a.localeCompare(b);
                })
                .map(([group, items]) => [group, items.sort((a, b) => a.album.title.localeCompare(b.album.title))]),
        );
    }, [filteredCollection, groupBy, groupedByArtist, t]);

    const handleClearAll = () => {
        setSearchTerm('');
        clearFilters();
        resetSort();
    };

    const handleItemClick = (item: CollectionItem) => {
        if (readOnly) {
            // Public collection: show modal
            setSelectedItem(item);
        } else {
            // Private collection: navigate to detail page
            sessionStorage.setItem(COLLECTION_SCROLL_KEY, String(window.scrollY));
            navigate(`/app/album/${item._id}`, {
                state: { backTo: '/app/collection' }
            });
        }
    };

    if (isLoading) {
        return (
            <div className="flex justify-center items-center min-h-screen">
                <span className="loading loading-spinner loading-lg"></span>
            </div>
        );
    }

    const hasAnyFilters = searchTerm !== '' ||
        filters.format !== 'all' ||
        filters.decade !== 'all' ||
        filters.addedPeriod !== 'all' ||
        filters.style !== 'all' ||
        filters.issueStatus !== 'all';

    return (
        <>
            {/* Advanced Filters */}
            <CollectionFilters
                filters={filters}
                onFiltersChange={setFilters}
                availableFormats={stats.availableFormats}
                availableDecades={stats.availableDecades}
                availableStyles={stats.availableStyles}
                styleCounts={stats.styleCounts}
                totalResults={collection.length}
                filteredResults={filteredCollection.length}
                onClearAll={hasAnyFilters ? handleClearAll : undefined}
                issueCount={issueCount}
                viewMode={readOnly ? undefined : viewMode}
                onViewModeChange={readOnly ? undefined : setViewMode}
                layout={layout}
                onLayoutChange={setLayout}
            />

            {/* Tracks View */}
            {viewMode === 'tracks' && !readOnly ? (
                <TracksView collection={filteredCollection} />
            ) : (
                <>
                    <div className="form-control mb-4">
                        <input
                            type="text"
                            placeholder={t('collection.searchAlbum')}
                            className="input input-bordered w-full"
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                        />
                    </div>

                    {(layout === 'grid' || layout === 'list') && !readOnly && (
                        <div className="form-control mb-4 max-w-xs">
                            <label className="label py-0.5">
                                <span className="label-text text-xs">{t('collection.groupBy', 'Group by')}</span>
                            </label>
                            <select
                                className="select select-bordered select-sm"
                                value={groupBy}
                                onChange={(event) => setGroupBy(event.target.value as GridGroupBy)}
                            >
                                <option value="artist">{t('common.artist')}</option>
                                {groupableFields.map((field) => (
                                    <option key={field._id} value={`custom:${field._id}`}>{field.name}</option>
                                ))}
                            </select>
                        </div>
                    )}

                    {/* Main content */}
                    {(layout === 'table' ? sortedCollection.length === 0 : Object.keys(groupedItems).length === 0) ? (
                        <div className="text-center py-20">
                            <h2 className="text-2xl font-semibold">{t('collection.noResults')}</h2>
                            <p className="mt-2 text-gray-400">{t('collection.tryAgain')}</p>
                        </div>
                    ) : (
                        <>
                            {layout === 'table' && (
                                <CollectionTableView
                                    items={sortedCollection}
                                    onItemClick={handleItemClick}
                                    onSort={handleSort}
                                    getSortIcon={getSortIcon}
                                />
                            )}
                            {layout === 'grid' && (
                                <CollectionGridView
                                    groupedItems={groupedItems}
                                    onItemClick={handleItemClick}
                                />
                            )}
                            {layout === 'list' && (
                                <CollectionListView
                                    groupedItems={groupedItems}
                                    onItemClick={handleItemClick}
                                />
                            )}
                        </>
                    )}
                </>
            )}

            {/* Public Album Modal (only for readOnly mode) */}
            {readOnly && (
                <PublicAlbumModal
                    item={selectedItem}
                    onClose={() => setSelectedItem(null)}
                />
            )}
        </>
    );
};

export default CollectionContent;
