import type { CollectionItem } from '../types/collection.types';

export function getCollectionItemCover(item: CollectionItem): string {
    return item.coverOverride?.url || item.album.cover_image || item.album.thumb || '/placeholder-album.svg';
}
