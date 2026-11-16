import { Request, Response } from 'express';
import type { Express } from 'express';
import fs from 'fs/promises';
import path from 'path';
import Album, { IAlbum, ITrack, ILabel } from '../models/Album';
import CollectionItem, { ICollectionItem, IPriceCache, ICoverOverride, PURCHASE_CURRENCIES, PurchaseCurrency } from '../models/CollectionItem';
import { csvImportService } from '../services/import.service';
import { csvExportService } from '../services/export.service';
import { getMarketplaceStats, getReleaseDetails } from '../services/discogs.service';
import { getPriceTTLHours, isPriceStale } from '../utils/price.utils';
import { getUserStyles } from '../services/collection.service';
import { cleanAlbumTitle, discogsRequest } from '../utils/discogs.utils';
import type { DiscogsReleaseResponse, MarketplaceStats } from '../types/discogs.types';
import AdminTaskExecution from '../models/AdminTaskExecution';
import { getValueForItem, getValueHistory, recordValueSnapshot } from '../services/valueSnapshot.service';
import { validateCustomFieldValues } from './customFields.controller';
import { logger } from '../config/logger.config';

// ===== Types =====

type AddToCollectionBody = {
  discogsId: number;
  title: string;
  artist: string;
  year: string;
  thumb: string;
  cover_image: string;
  format: ICollectionItem['format'];
  styles?: string[];
  tracklist?: ITrack[];
  labels?: ILabel[];
  mediaCondition?: string;
  sleeveCondition?: string;
  catno?: string;
  isbn?: string;
};

type AlbumMetadataBody = {
  title?: unknown;
  artist?: unknown;
  year?: unknown;
  styles?: unknown;
  tracklist?: unknown;
  labels?: unknown;
};

export type PopulatedCollectionItem = ICollectionItem & {
  album: IAlbum;
};

const MAX_CATNO_LENGTH = 100;
const MAX_ISBN_LENGTH = 32;
const MAX_PURCHASE_PRICE = 1000000000;
const MAX_FORMAT_DESCRIPTIONS = 50;
const MAX_FORMAT_DESCRIPTION_LENGTH = 100;
const MAX_FORMAT_TEXT_LENGTH = 200;
const MAX_STYLES = 50;
const MAX_TRACKS = 500;
const MAX_LABELS = 50;
const COVERS_DIR = path.join(__dirname, '../../uploads/covers');

function parseIdentifier(value: unknown, fieldName: string, maxLength: number): { value?: string; error?: string } {
  if (value === undefined || value === null) {
    return { value: '' };
  }
  if (typeof value !== 'string') {
    return { error: `${fieldName} must be a string` };
  }

  const normalized = value.trim();
  if (normalized.length > maxLength) {
    return { error: `${fieldName} must be at most ${maxLength} characters` };
  }
  return { value: normalized };
}

function parsePurchasePrice(value: unknown): { value?: number | null; error?: string } {
  if (value === undefined) return {};
  if (value === null || value === '') return { value: null };

  const parsed = typeof value === 'number'
    ? value
    : typeof value === 'string' && value.trim()
      ? Number(value)
      : NaN;
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > MAX_PURCHASE_PRICE) {
    return { error: `Purchase price must be between 0 and ${MAX_PURCHASE_PRICE}` };
  }
  return { value: parsed };
}

function parsePurchaseCurrency(value: unknown): { value?: PurchaseCurrency | null; error?: string } {
  if (value === undefined || value === null || value === '') return { value: null };
  if (typeof value !== 'string' || !PURCHASE_CURRENCIES.includes(value as PurchaseCurrency)) {
    return { error: 'Unsupported purchase currency' };
  }
  return { value: value as PurchaseCurrency };
}

function parseFormatDetails(value: unknown): { value?: { descriptions: string[]; text: string }; error?: string } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { error: 'Format details must be an object' };
  }

  const { descriptions, text } = value as Record<string, unknown>;
  if (!Array.isArray(descriptions) || descriptions.length > MAX_FORMAT_DESCRIPTIONS) {
    return { error: 'Format details must contain at most 50 values' };
  }
  if (typeof text !== 'string' || text.trim().length > MAX_FORMAT_TEXT_LENGTH) {
    return { error: 'Format text must be at most 200 characters' };
  }

  const cleaned = [...new Set(descriptions.map((description) =>
    typeof description === 'string' ? description.trim() : ''
  ).filter(Boolean))];
  if (cleaned.some((description) => description.length > MAX_FORMAT_DESCRIPTION_LENGTH)) {
    return { error: 'Each format detail must be at most 100 characters' };
  }

  return { value: { descriptions: cleaned, text: text.trim() } };
}

function parseAlbumMetadata(body: AlbumMetadataBody): { value?: Pick<IAlbum, 'title' | 'artist' | 'year' | 'styles' | 'tracklist' | 'labels'>; error?: string } {
  const { title, artist, year, styles, tracklist, labels } = body;
  if (typeof title !== 'string' || !title.trim()) {
    return { error: 'Album title is required' };
  }
  if (typeof artist !== 'string' || !artist.trim()) {
    return { error: 'Artist is required' };
  }
  if (year !== undefined && typeof year !== 'string') {
    return { error: 'Year must be a string' };
  }
  if (!Array.isArray(styles) || !Array.isArray(tracklist) || !Array.isArray(labels)) {
    return { error: 'Styles, tracklist, and labels must be arrays' };
  }
  if (styles.length > MAX_STYLES || tracklist.length > MAX_TRACKS || labels.length > MAX_LABELS) {
    return { error: 'Too many styles, tracks, or labels' };
  }

  const cleanedStyles = [...new Set(styles.map((style) => typeof style === 'string' ? style.trim() : '').filter(Boolean))];
  if (cleanedStyles.some((style) => style.length > 100)) {
    return { error: 'Styles must be at most 100 characters' };
  }

  const cleanedTracklist: ITrack[] = [];
  for (const track of tracklist) {
    if (!track || typeof track !== 'object') {
      return { error: 'Each track must be an object' };
    }
    const candidate = track as Record<string, unknown>;
    const position = typeof candidate.position === 'string' ? candidate.position.trim() : '';
    const trackTitle = typeof candidate.title === 'string' ? candidate.title.trim() : '';
    const duration = typeof candidate.duration === 'string' ? candidate.duration.trim() : '';
    const trackArtist = typeof candidate.artist === 'string' ? candidate.artist.trim() : '';
    if (!position && !trackTitle && !duration && !trackArtist) continue;
    if ([position, trackTitle, duration, trackArtist].some((value) => value.length > 500)) {
      return { error: 'Track fields must be at most 500 characters' };
    }
    cleanedTracklist.push({ position, title: trackTitle, duration, artist: trackArtist });
  }

  const cleanedLabels: ILabel[] = [];
  for (const label of labels) {
    if (!label || typeof label !== 'object') {
      return { error: 'Each label must be an object' };
    }
    const candidate = label as Record<string, unknown>;
    const name = typeof candidate.name === 'string' ? candidate.name.trim() : '';
    const catno = typeof candidate.catno === 'string' ? candidate.catno.trim() : '';
    if (!name && !catno) continue;
    if (name.length > 200 || catno.length > MAX_CATNO_LENGTH) {
      return { error: 'Label values are too long' };
    }
    const discogsId = typeof candidate.discogsId === 'number' && Number.isInteger(candidate.discogsId) && candidate.discogsId > 0 ? candidate.discogsId : undefined;
    cleanedLabels.push({ name, catno, ...(discogsId ? { discogsId } : {}) });
  }

  return {
    value: {
      title: title.trim(),
      artist: artist.trim(),
      year: typeof year === 'string' ? year.trim() : '',
      styles: cleanedStyles,
      tracklist: cleanedTracklist,
      labels: cleanedLabels,
    },
  };
}

function isUploadOverride(override?: ICoverOverride | null): override is ICoverOverride {
  return Boolean(override?.source === 'upload' && override.url.startsWith('/uploads/covers/'));
}

async function removeUnusedUpload(override?: ICoverOverride | null, excludedItemId?: string): Promise<void> {
  if (!isUploadOverride(override)) return;

  try {
    const remainingUses = await CollectionItem.countDocuments({
      'coverOverride.url': override.url,
      ...(excludedItemId ? { _id: { $ne: excludedItemId } } : {}),
    });
    if (remainingUses > 0) return;

    const filePath = path.join(COVERS_DIR, path.basename(override.url));
    await fs.unlink(filePath).catch(() => undefined);
  } catch (error) {
    console.warn('Unable to remove an unused uploaded cover:', error);
  }
}

async function isValidImageFile(filePath: string): Promise<boolean> {
  const handle = await fs.open(filePath, 'r');
  try {
    const header = Buffer.alloc(12);
    await handle.read(header, 0, header.length, 0);
    const isJpeg = header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
    const isPng = header.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const isWebp = header.subarray(0, 4).toString() === 'RIFF' && header.subarray(8, 12).toString() === 'WEBP';
    return isJpeg || isPng || isWebp;
  } finally {
    await handle.close();
  }
}

function buildPriceCache(stats: MarketplaceStats | null): IPriceCache | undefined {
  if (!stats) return undefined;

  return {
    mint: stats.mint ?? undefined,
    nearMint: stats.nearMint ?? undefined,
    veryGoodPlus: stats.veryGoodPlus ?? undefined,
    veryGood: stats.veryGood ?? undefined,
    goodPlus: stats.goodPlus ?? undefined,
    good: stats.good ?? undefined,
    fair: stats.fair ?? undefined,
    poor: stats.poor ?? undefined,
    currency: stats.currency,
    updatedAt: new Date(),
  };
}

export interface PriceSyncResult {
  syncedReleases: number;
  syncedItems: number;
  skippedFresh: number;
  skippedNoData: number;
  totalReleases: number;
  totalItems: number;
  totalValue: number;
  currency: string;
  forceRefresh: boolean;
}

/**
 * Core price sync logic. Iterates over collection items grouped by release,
 * fetches prices from Discogs, and updates the database.
 * Accepts a progress callback and an optional abort signal.
 */
export async function executePriceSync(
  items: PopulatedCollectionItem[],
  options: {
    forceRefresh?: boolean;
    logLabel?: string;
    onProgress?: (event: Record<string, unknown>) => void;
    shouldAbort?: () => boolean;
  } = {}
): Promise<PriceSyncResult> {
  const forceRefresh = options.forceRefresh ?? false;
  const logLabel = options.logLabel ?? 'PriceSync';
  const onProgress = options.onProgress ?? (() => {});
  const shouldAbort = options.shouldAbort ?? (() => false);

  const groupedByRelease = new Map<number, PopulatedCollectionItem[]>();
  const noDiscogsItems: PopulatedCollectionItem[] = [];

  for (const item of items) {
    const discogsId = item.album?.discogsId;
    if (!discogsId) {
      noDiscogsItems.push(item);
      continue;
    }
    if (!groupedByRelease.has(discogsId)) {
      groupedByRelease.set(discogsId, []);
    }
    groupedByRelease.get(discogsId)!.push(item);
  }

  const totalReleases = groupedByRelease.size;
  const totalItems = items.length;
  let syncedReleases = 0;
  let syncedItems = 0;
  let skippedFresh = 0;
  let skippedNoData = 0;
  let releaseIdx = 0;

  logger.info(`[${logLabel}] Starting sync: ${totalItems} items, ${totalReleases} unique releases, ${noDiscogsItems.length} without discogsId, forceRefresh=${forceRefresh}`);

  for (const [discogsId, releaseItems] of groupedByRelease) {
    releaseIdx++;
    const firstItem = releaseItems[0];
    const artist = firstItem.album?.artist || 'Unknown';
    const title = firstItem.album?.title || 'Unknown';

    const shouldSync = forceRefresh || releaseItems.some(item => isPriceStale(item.priceCache?.updatedAt));

    if (!shouldSync) {
      skippedFresh += releaseItems.length;
      continue;
    }

    onProgress({
      type: 'progress',
      current: releaseIdx,
      total: totalReleases,
      artist,
      title,
      itemCount: releaseItems.length,
    });

    const stats = await getMarketplaceStats(discogsId, { forceRefresh });

    if (stats) {
      const priceCache = buildPriceCache(stats);

      await CollectionItem.updateMany(
        { _id: { $in: releaseItems.map(item => item._id) } },
        { $set: { priceCache } }
      );

      for (const item of releaseItems) {
        item.priceCache = priceCache;
      }

      syncedReleases++;
      syncedItems += releaseItems.length;
      logger.debug(`[${logLabel}] ${releaseIdx}/${totalReleases} SUCCESS - ${artist} - ${title} (${releaseItems.length} items) | VG+: ${stats.veryGoodPlus} ${stats.currency}`);
    } else {
      skippedNoData += releaseItems.length;
      logger.debug(`[${logLabel}] ${releaseIdx}/${totalReleases} NO DATA - ${artist} - ${title}`);
    }

    if (shouldAbort()) {
      logger.info(`[${logLabel}] Aborted.`);
      break;
    }
  }

  let totalValue = 0;
  let currency = 'USD';
  for (const item of items) {
    const value = getValueForItem(item);
    if (value > 0) {
      totalValue += value;
      currency = item.priceCache?.currency || 'USD';
    }
  }

  const result: PriceSyncResult = {
    syncedReleases,
    syncedItems,
    skippedFresh,
    skippedNoData,
    totalReleases,
    totalItems,
    totalValue: Math.round(totalValue * 100) / 100,
    currency,
    forceRefresh,
  };

  logger.info(`[${logLabel}] Complete: ${syncedReleases}/${totalReleases} releases synced (${syncedItems} items), ${skippedFresh} fresh, ${skippedNoData} no data, ${noDiscogsItems.length} no discogsId. Total value: ${totalValue.toFixed(2)} ${currency}`);

  return result;
}

/**
 * SSE wrapper around executePriceSync for direct HTTP streaming.
 */
export async function streamPriceSync(
  res: Response,
  items: PopulatedCollectionItem[],
  options?: {
    forceRefresh?: boolean;
    logLabel?: string;
  }
) {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }

  let isAborted = false;
  res.on('close', () => {
    isAborted = true;
  });

  const result = await executePriceSync(items, {
    forceRefresh: options?.forceRefresh,
    logLabel: options?.logLabel,
    onProgress: (event) => {
      if (!isAborted) {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      }
    },
    shouldAbort: () => isAborted,
  });

  if (!isAborted) {
    res.write(`data: ${JSON.stringify({ type: 'complete', ...result })}\n\n`);
    res.end();
  }

  return !isAborted;
}

// ===== CSV Import =====

export async function downloadTemplate(req: Request, res: Response) {
  const csvContent = [
    'Artist,Album,Year (Optional),Format (Vinyl or CD),Release ID (Optional),Catalog Number (Optional),ISBN (Optional)',
    'Daft Punk,Discovery,2001,Vinyl,,,',
    'Radiohead,OK Computer,1997,CD,1252837,CDNODATA 29,',
    'Pink Floyd,The Dark Side Of The Moon,1973,Vinyl,249504,,'
  ].join('\n');

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="musivault_import_template.csv"');
  res.status(200).send(csvContent);
}

export async function exportCollectionCSV(req: Request, res: Response) {
  try {
    if (!req.user) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    const csvContent = await csvExportService.buildCollectionCsv(req.user._id);
    const date = new Date().toISOString().slice(0, 10);
    const safeUsername = String(req.user.username || 'collection').replace(/[^a-zA-Z0-9_-]/g, '_');
    const filename = `musivault_${safeUsername}_${date}.csv`;

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    // BOM so Excel opens accented artist names correctly.
    res.status(200).send('﻿' + csvContent);
  } catch (error) {
    logger.error({ err: error }, 'Error exporting collection CSV');
    res.status(500).json({ message: 'Internal server error' });
  }
}

export async function importCollectionCSV(req: Request, res: Response) {
  try {
    if (!req.user) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    const file = (req as any).file as Express.Multer.File | undefined;
    if (!file) {
      res.status(400).json({ message: 'Missing CSV file. Form field name must be "file".' });
      return;
    }

    const result = await csvImportService.importFromCsv(
      file.buffer,
      req.user._id,
      file.originalname
    );

    res.status(202).json({
      message: `Import started with ${result.totalRows} rows`,
      logId: result.logId,
      totalRows: result.totalRows,
      status: 'processing'
    });
  } catch (error) {
    logger.error({ err: error }, 'Error starting CSV import');
    res.status(500).json({ message: 'Internal server error' });
  }
}

// ===== Import Logs =====

export async function getImportLogs(req: Request, res: Response) {
  try {
    if (!req.user) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    const limit = parseInt(req.query.limit as string) || 10;
    const logs = await csvImportService.getImportLogs(req.user._id, limit);
    res.status(200).json(logs);
  } catch (error) {
    logger.error({ err: error }, 'Error fetching import logs');
    res.status(500).json({ message: 'Internal server error' });
  }
}

export async function getImportLogById(req: Request, res: Response) {
  try {
    if (!req.user) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    const { logId } = req.params;
    const log = await csvImportService.getImportLogById(logId, req.user._id);

    if (!log) {
      res.status(404).json({ message: 'Import log not found' });
      return;
    }

    res.status(200).json(log);
  } catch (error) {
    logger.error({ err: error }, 'Error fetching import log');
    res.status(500).json({ message: 'Internal server error' });
  }
}

export async function downloadImportLog(req: Request, res: Response) {
  try {
    if (!req.user) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    const { logId } = req.params;
    const log = await csvImportService.getImportLogById(logId, req.user._id);

    if (!log) {
      res.status(404).json({ message: 'Import log not found' });
      return;
    }

    // Format the log for download
    const downloadData = {
      importedAt: log.importedAt,
      fileName: log.fileName,
      summary: {
        totalRows: log.totalRows,
        successCount: log.successCount,
        failCount: log.failCount,
        skipCount: log.skipCount
      },
      entries: log.entries
    };

    const filename = `import_log_${logId}.json`;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.status(200).send(JSON.stringify(downloadData, null, 2));
  } catch (error) {
    logger.error({ err: error }, 'Error downloading import log');
    res.status(500).json({ message: 'Internal server error' });
  }
}

// ===== Collection CRUD =====

export async function getMyCollection(req: Request, res: Response) {
  try {
    if (!req.user) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    const { sort, limit, style } = req.query;
    let query = CollectionItem.find({ user: req.user._id })
      .populate<{ album: IAlbum }>('album');

    if (sort === 'latest') {
      query = query.sort({ addedAt: -1 });
    }

    if (limit) {
      const numLimit = parseInt(limit as string, 10);
      if (!isNaN(numLimit)) {
        query = query.limit(numLimit);
      }
    }

    let collection = await query.exec();

    // Filter by style if provided
    if (style && typeof style === 'string') {
      collection = collection.filter(item =>
        item.album && item.album.styles && item.album.styles.includes(style)
      );
    }

    // Sort by artist if not sorting by latest
    if (sort !== 'latest') {
      collection.sort((a, b) => {
        if (a.album && b.album) {
          return a.album.artist.localeCompare(b.album.artist);
        }
        return 0;
      });
    }

    res.status(200).json(collection);
  } catch (error) {
    logger.error({ err: error }, 'Error fetching collection');
    res.status(500).json({ message: 'Internal server error' });
  }
}

export async function getCollectionItemById(req: Request, res: Response) {
  try {
    if (!req.user) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    const { itemId } = req.params;
    const item = await CollectionItem.findOne({
      _id: itemId,
      user: req.user._id
    }).populate('album');

    if (!item) {
      res.status(404).json({ error: 'Item not found' });
      return;
    }

    res.status(200).json(item);
  } catch (error) {
    logger.error({ err: error }, 'Error fetching collection item');
    res.status(500).json({ error: 'Failed to fetch collection item' });
  }
}

export async function addToCollection(req: Request, res: Response) {
  try {
    if (!req.user) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    const { discogsId, title, artist, year, thumb, cover_image, format, styles, tracklist, labels, mediaCondition, sleeveCondition, catno, isbn } = req.body as AddToCollectionBody;
    const parsedCatno = parseIdentifier(catno, 'Catalog number', MAX_CATNO_LENGTH);
    const parsedIsbn = parseIdentifier(isbn, 'ISBN', MAX_ISBN_LENGTH);
    if (parsedCatno.error || parsedIsbn.error) {
      res.status(400).json({ message: parsedCatno.error || parsedIsbn.error });
      return;
    }

    // Find or create album
    let album = await Album.findOne({ discogsId });
    if (!album) {
      album = new Album({
        discogsId,
        title,
        artist: artist.replace(/\s\(\d+\)$/, ''),
        year,
        thumb,
        cover_image,
        styles: styles || [],
        tracklist: tracklist || [],
        labels: labels || []
      });
      await album.save();
    }

    // Check for duplicate
    const existingItem = await CollectionItem.findOne({
      user: req.user._id,
      album: album._id,
      format: format
    });

    if (existingItem) {
      res.status(409).json({ message: 'You already have this album in this format.' });
      return;
    }

    // Create collection item
    const priceStats = discogsId ? await getMarketplaceStats(discogsId) : null;

    const newItem = new CollectionItem({
      user: req.user._id,
      album: album._id,
      format: format,
      mediaCondition: mediaCondition || null,
      sleeveCondition: sleeveCondition || null,
      priceCache: buildPriceCache(priceStats),
      catno: parsedCatno.value,
      isbn: parsedIsbn.value,
    });
    await newItem.save();

    res.status(201).json({ message: 'Album added to your collection!', item: newItem });
  } catch (error) {
    logger.error({ err: error }, 'Error adding to collection');
    res.status(500).json({ message: 'Internal server error' });
  }
}

export async function deleteFromCollection(req: Request, res: Response) {
  try {
    if (!req.user) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    const { itemId } = req.params;
    const itemToDelete = await CollectionItem.findOneAndDelete({
      _id: itemId,
      user: req.user._id
    });

    if (!itemToDelete) {
      res.status(404).json({ message: 'Item not found in your collection.' });
      return;
    }

    await removeUnusedUpload(itemToDelete.coverOverride, String(itemToDelete._id));

    res.status(200).json({ message: 'Album removed from your collection.' });
  } catch (error) {
    logger.error({ err: error }, 'Error deleting from collection');
    res.status(500).json({ message: 'Internal server error' });
  }
}

export async function updateCollectionItem(req: Request, res: Response) {
  try {
    if (!req.user) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    const { itemId } = req.params;
    const { format, mediaCondition, sleeveCondition, customFields, catno, isbn, purchasePrice, purchaseCurrency } = req.body;

    // Build update object dynamically
    const updateFields: Record<string, unknown> = {};

    if (format !== undefined) {
      const parsed = parseFormatDetails(format);
      if (parsed.error) {
        res.status(400).json({ message: parsed.error });
        return;
      }
      updateFields['format.descriptions'] = parsed.value?.descriptions;
      updateFields['format.text'] = parsed.value?.text;
    }

    if (mediaCondition !== undefined) {
      updateFields["mediaCondition"] = mediaCondition;
    }

    if (sleeveCondition !== undefined) {
      updateFields["sleeveCondition"] = sleeveCondition;
    }

    if (catno !== undefined) {
      const parsed = parseIdentifier(catno, 'Catalog number', MAX_CATNO_LENGTH);
      if (parsed.error) {
        res.status(400).json({ message: parsed.error });
        return;
      }
      updateFields["catno"] = parsed.value;
    }

    if (isbn !== undefined) {
      const parsed = parseIdentifier(isbn, 'ISBN', MAX_ISBN_LENGTH);
      if (parsed.error) {
        res.status(400).json({ message: parsed.error });
        return;
      }
      updateFields["isbn"] = parsed.value;
    }

    if (purchasePrice !== undefined) {
      const parsedPrice = parsePurchasePrice(purchasePrice);
      if (parsedPrice.error) {
        res.status(400).json({ message: parsedPrice.error });
        return;
      }

      if (parsedPrice.value === null) {
        updateFields["purchasePrice"] = null;
        updateFields["purchaseCurrency"] = null;
      } else {
        const parsedCurrency = parsePurchaseCurrency(purchaseCurrency);
        if (parsedCurrency.error || !parsedCurrency.value) {
          res.status(400).json({ message: parsedCurrency.error || 'Purchase currency is required' });
          return;
        }
        updateFields["purchasePrice"] = parsedPrice.value;
        updateFields["purchaseCurrency"] = parsedCurrency.value;
      }
    } else if (purchaseCurrency !== undefined) {
      res.status(400).json({ message: 'Purchase price is required when setting a purchase currency' });
      return;
    }

    if (customFields !== undefined) {
      if (typeof customFields !== 'object' || customFields === null || Array.isArray(customFields)) {
        res.status(400).json({ message: 'customFields must be an object' });
        return;
      }

      const validation = await validateCustomFieldValues(
        req.user._id.toString(),
        customFields as Record<string, string>
      );

      if (!validation.valid) {
        res.status(400).json({ message: validation.error });
        return;
      }

      updateFields["customFields"] = validation.sanitized;
    }

    // Require at least one field to update
    if (Object.keys(updateFields).length === 0) {
      res.status(400).json({ message: "No valid fields to update" });
      return;
    }

    const updatedItem = await CollectionItem.findOneAndUpdate(
      { _id: itemId, user: req.user._id },
      { $set: updateFields },
      { new: true }
    ).populate('album');

    if (!updatedItem) {
      res.status(404).json({ message: 'Item not found in your collection' });
      return;
    }

    res.status(200).json(updatedItem);
  } catch (error) {
    logger.error({ err: error }, 'Error updating collection item');
    res.status(500).json({ message: 'Internal server error' });
  }
}

export async function updateAlbumMetadata(req: Request, res: Response) {
  try {
    if (!req.user) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    const metadata = parseAlbumMetadata(req.body as AlbumMetadataBody);
    if (metadata.error || !metadata.value) {
      res.status(400).json({ message: metadata.error || 'Invalid album metadata' });
      return;
    }

    const item = await CollectionItem.findOne({
      _id: req.params.itemId,
      user: req.user._id,
    }).populate<{ album: IAlbum }>('album');
    if (!item || !item.album) {
      res.status(404).json({ message: 'Item not found in your collection' });
      return;
    }

    Object.assign(item.album, metadata.value, { lastEditedBy: req.user._id });
    await item.album.save();

    const updatedItem = await CollectionItem.findById(item._id).populate('album');
    res.status(200).json(updatedItem);
  } catch (error) {
    console.error('Error updating album metadata:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
}

export async function selectDiscogsCover(req: Request, res: Response) {
  try {
    if (!req.user) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    const { url } = req.body as { url?: unknown };
    if (typeof url !== 'string' || !url.startsWith('https://')) {
      res.status(400).json({ message: 'A valid Discogs image URL is required' });
      return;
    }

    const item = await CollectionItem.findOne({
      _id: req.params.itemId,
      user: req.user._id,
    }).populate<{ album: IAlbum }>('album');
    if (!item || !item.album) {
      res.status(404).json({ message: 'Item not found in your collection' });
      return;
    }
    if (!item.album.discogsId) {
      res.status(400).json({ message: 'This album has no Discogs release' });
      return;
    }

    const release = await getReleaseDetails(String(item.album.discogsId));
    if (!release.images.some((image) => image.url === url)) {
      res.status(400).json({ message: 'Selected image is not part of this Discogs release' });
      return;
    }

    const previousOverride = item.coverOverride;
    item.coverOverride = { source: 'discogs', url };
    await item.save();
    await removeUnusedUpload(previousOverride, String(item._id));

    const updatedItem = await CollectionItem.findById(item._id).populate('album');
    res.status(200).json(updatedItem);
  } catch (error) {
    console.error('Error selecting Discogs cover:', error);
    res.status(500).json({ message: 'Unable to select the Discogs cover' });
  }
}

export async function uploadCollectionCover(req: Request, res: Response) {
  const file = (req as any).file as Express.Multer.File | undefined;

  try {
    if (!req.user) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }
    if (!file) {
      res.status(400).json({ message: 'A cover image is required' });
      return;
    }
    if (!await isValidImageFile(file.path)) {
      await fs.unlink(file.path).catch(() => undefined);
      res.status(400).json({ message: 'The uploaded file is not a valid JPEG, PNG, or WebP image' });
      return;
    }

    const item = await CollectionItem.findOne({
      _id: req.params.itemId,
      user: req.user._id,
    });
    if (!item) {
      await fs.unlink(file.path).catch(() => undefined);
      res.status(404).json({ message: 'Item not found in your collection' });
      return;
    }

    const previousOverride = item.coverOverride;
    item.coverOverride = { source: 'upload', url: `/uploads/covers/${file.filename}` };
    await item.save();
    await removeUnusedUpload(previousOverride, String(item._id));

    const updatedItem = await CollectionItem.findById(item._id).populate('album');
    res.status(200).json(updatedItem);
  } catch (error) {
    if (file) await fs.unlink(file.path).catch(() => undefined);
    console.error('Error uploading collection cover:', error);
    res.status(500).json({ message: 'Unable to upload the cover image' });
  }
}

export async function clearCollectionCover(req: Request, res: Response) {
  try {
    if (!req.user) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    const item = await CollectionItem.findOne({
      _id: req.params.itemId,
      user: req.user._id,
    });
    if (!item) {
      res.status(404).json({ message: 'Item not found in your collection' });
      return;
    }

    const previousOverride = item.coverOverride;
    item.coverOverride = null;
    await item.save();
    await removeUnusedUpload(previousOverride, String(item._id));

    const updatedItem = await CollectionItem.findById(item._id).populate('album');
    res.status(200).json(updatedItem);
  } catch (error) {
    console.error('Error clearing collection cover:', error);
    res.status(500).json({ message: 'Unable to restore the default cover' });
  }
}

export async function ignoreFormatVerificationAlert(req: Request, res: Response) {
  try {
    if (!req.user) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    const { itemId } = req.params;
    const item = await CollectionItem.findOne({
      _id: itemId,
      user: req.user._id
    }).populate('album');

    if (!item) {
      res.status(404).json({ message: 'Item not found in your collection' });
      return;
    }

    if (!item.formatVerification || item.formatVerification.status === 'match') {
      res.status(400).json({ message: 'No active format verification alert to ignore' });
      return;
    }

    item.formatVerification.ignoredAt = new Date();
    await item.save();

    res.status(200).json(item);
  } catch (error) {
    logger.error({ err: error }, 'Error ignoring format verification alert');
    res.status(500).json({ message: 'Internal server error' });
  }
}

export async function restoreFormatVerificationAlert(req: Request, res: Response) {
  try {
    if (!req.user) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    const { itemId } = req.params;
    const item = await CollectionItem.findOne({
      _id: itemId,
      user: req.user._id
    }).populate('album');

    if (!item) {
      res.status(404).json({ message: 'Item not found in your collection' });
      return;
    }

    if (!item.formatVerification || item.formatVerification.status === 'match' || !item.formatVerification.ignoredAt) {
      res.status(400).json({ message: 'No ignored format verification alert to restore' });
      return;
    }

    item.formatVerification.ignoredAt = null;
    await item.save();

    res.status(200).json(item);
  } catch (error) {
    logger.error({ err: error }, 'Error restoring format verification alert');
    res.status(500).json({ message: 'Internal server error' });
  }
}

// ===== Album Rematch =====

export async function rematchAlbum(req: Request, res: Response) {
  try {
    if (!req.user) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    const { itemId } = req.params;
    const { newDiscogsId, format } = req.body;

    if (!newDiscogsId || typeof newDiscogsId !== 'number') {
      res.status(400).json({ message: 'newDiscogsId is required and must be a number' });
      return;
    }

    // Find the collection item
    const item = await CollectionItem.findOne({
      _id: itemId,
      user: req.user._id
    }).populate('album');

    if (!item) {
      res.status(404).json({ message: 'Item not found in your collection' });
      return;
    }

    const releaseData = await discogsRequest<DiscogsReleaseResponse>(`/releases/${newDiscogsId}`);
    const cleanedTitle = cleanAlbumTitle(releaseData.title);

    // Update the album with new Discogs data
    const album = item.album as any;
    const previousDiscogsCover = item.coverOverride?.source === 'discogs' ? item.coverOverride : null;
    album.discogsId = newDiscogsId;
    album.title = cleanedTitle;
    album.artist = (releaseData.artists?.map((a: any) => a.name).join(', ') || album.artist).replace(/\s\(\d+\)$/, '');
    album.year = releaseData.year?.toString() || album.year;
    album.cover_image = releaseData.images?.find((img: any) => img.type === 'primary')?.uri
      || releaseData.images?.[0]?.uri
      || album.cover_image;
    album.thumb = releaseData.images?.[0]?.uri150 || album.thumb;
    album.styles = releaseData.styles || album.styles;
    album.tracklist = releaseData.tracklist?.map((t: any) => ({
      position: t.position || '',
      title: t.title || '',
      duration: t.duration || '',
      artist: t.artists?.map((a: any) => a.name).join(', ') || ''
    })) || [];
    album.labels = releaseData.labels?.map((l: any) => ({
      name: l.name || '',
      catno: l.catno || '',
      discogsId: l.id
    })) || [];

    if (format?.name) {
      item.format = {
        name: format.name,
        descriptions: format.descriptions || [],
        text: format.text || ''
      };
    }

    item.formatVerification = null;
    item.priceCache = buildPriceCache(await getMarketplaceStats(newDiscogsId));
    if (previousDiscogsCover) {
      item.coverOverride = null;
    }

    await album.save();
    await item.save();

    // Return the updated item
    const updatedItem = await CollectionItem.findById(itemId).populate('album');
    res.status(200).json(updatedItem);
  } catch (error: any) {
    logger.error({ err: error }, 'Error rematching album');
    if (error.response?.status === 404) {
      res.status(404).json({ message: 'Release not found on Discogs' });
      return;
    }
    if (error.response?.status === 429) {
      res.status(429).json({ message: 'Too many requests! Please wait about 30 seconds before trying again.' });
      return;
    }
    // MongoDB duplicate key error - album already exists in collection
    if (error.code === 11000) {
      res.status(409).json({ message: 'This album already exists in your collection' });
      return;
    }
    res.status(500).json({ message: 'Internal server error' });
  }
}

// ===== Style Filter =====

export async function getStyles(req: Request, res: Response) {
  try {
    if (!req.user) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    const styles = await getUserStyles(req.user._id);

    res.status(200).json(styles);
  } catch (error) {
    logger.error({ err: error }, 'Error fetching styles');
    res.status(500).json({ message: 'Internal server error' });
  }
}

// ===== Manual Album Entry =====

interface ManualAlbumBody {
  title: string;
  artist: string;
  year?: string;
  format: string;
  catno?: string;
  isbn?: string;
}

export async function addManualAlbum(req: Request, res: Response) {
  const file = (req as any).file as Express.Multer.File | undefined;
  let uploadedFileWasPersisted = false;
  const discardUploadedFile = async () => {
    if (file && !uploadedFileWasPersisted) {
      await fs.unlink(file.path).catch(() => undefined);
    }
  };

  try {
    if (!req.user) {
      await discardUploadedFile();
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    const { title, artist, year, format, catno, isbn } = req.body as ManualAlbumBody;

    // Validate required fields
    if (!title || !artist || !format) {
      await discardUploadedFile();
      res.status(400).json({ message: 'Title, artist, and format are required' });
      return;
    }

    const parsedCatno = parseIdentifier(catno, 'Catalog number', MAX_CATNO_LENGTH);
    const parsedIsbn = parseIdentifier(isbn, 'ISBN', MAX_ISBN_LENGTH);
    if (parsedCatno.error || parsedIsbn.error) {
      await discardUploadedFile();
      res.status(400).json({ message: parsedCatno.error || parsedIsbn.error });
      return;
    }

    // Handle cover image if uploaded
    let coverImagePath = '';
    if (file) {
      if (!await isValidImageFile(file.path)) {
        await fs.unlink(file.path).catch(() => undefined);
        res.status(400).json({ message: 'The uploaded file is not a valid JPEG, PNG, or WebP image' });
        return;
      }
      // The file path is relative to the uploads directory
      coverImagePath = `/uploads/covers/${file.filename}`;
    }

    // Create manual album
    const album = new Album({
      isManual: true,
      title: title.trim(),
      artist: artist.trim(),
      year: year?.trim() || '',
      thumb: coverImagePath,
      cover_image: coverImagePath,
      styles: [],
      tracklist: [],
      labels: []
    });
    await album.save();
    uploadedFileWasPersisted = Boolean(file);

    // Create collection item
    const newItem = new CollectionItem({
      user: req.user._id,
      album: album._id,
      format: {
        name: format,
        descriptions: [],
        text: format
      },
      catno: parsedCatno.value,
      isbn: parsedIsbn.value,
    });
    await newItem.save();

    res.status(201).json({
      message: 'Manual album added to your collection!',
      item: newItem,
      album: album
    });
  } catch (error) {
    await discardUploadedFile();
    console.error('Error adding manual album:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
}

// ===== Collection Value Sync =====

/**
 * Fetch and store the price for a single collection item (fire-and-forget helper)
 */
async function fetchPriceForItem(itemId: string, discogsId: number): Promise<void> {
  try {
    const stats = await getMarketplaceStats(discogsId);
    if (stats) {
      await CollectionItem.findByIdAndUpdate(itemId, {
        $set: {
          priceCache: {
            mint: stats.mint,
            nearMint: stats.nearMint,
            veryGoodPlus: stats.veryGoodPlus,
            veryGood: stats.veryGood,
            goodPlus: stats.goodPlus,
            good: stats.good,
            fair: stats.fair,
            poor: stats.poor,
            currency: stats.currency,
            updatedAt: new Date(),
          }
        }
      });
    }
  } catch (err) {
    logger.error({ err }, `[PriceSync] Error fetching price for item ${itemId}`);
  }
}

export async function getCollectionSyncInfo(req: Request, res: Response) {
  try {
    if (!req.user) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    const collectionItems = await CollectionItem.find({ user: req.user._id })
      .select('priceCache album')
      .populate<{ album: Pick<IAlbum, 'discogsId'> }>('album', 'discogsId');

    // Use the last admin task execution for refresh-prices to compute next sync
    const lastExecution = await AdminTaskExecution.findOne({ taskId: 'refresh-prices' })
      .sort({ executedAt: -1 })
      .lean();

    let nextAutoSyncAt: Date | null = null;
    if (lastExecution?.executedAt) {
      const ttlMs = getPriceTTLHours() * 60 * 60 * 1000;
      let ts = new Date(lastExecution.executedAt).getTime();
      const now = Date.now();
      while (ts <= now) {
        ts += ttlMs;
      }
      nextAutoSyncAt = new Date(ts);
    }

    const lastSyncedAt = collectionItems.reduce<Date | null>((latest, item) => {
      const updatedAt = item.priceCache?.updatedAt ? new Date(item.priceCache.updatedAt) : null;
      if (!updatedAt || Number.isNaN(updatedAt.getTime())) {
        return latest;
      }
      if (!latest || updatedAt.getTime() > latest.getTime()) {
        return updatedAt;
      }
      return latest;
    }, null);

    res.status(200).json({
      nextAutoSyncAt: nextAutoSyncAt?.toISOString() ?? null,
      lastSyncedAt: lastSyncedAt?.toISOString() ?? null,
      ttlHours: getPriceTTLHours(),
    });
  } catch (error) {
    logger.error({ err: error }, 'Error fetching collection sync info');
    res.status(500).json({ message: 'Internal server error' });
  }
}

export async function getCollectionValueHistory(req: Request, res: Response) {
  try {
    if (!req.user) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    // Refresh the current day before reading. The series is otherwise written
    // only by the price sync task, and this is what makes an add, a delete or a
    // manual sync show up straight away without instrumenting those mutations.
    // It writes nothing when the total is unchanged.
    await recordValueSnapshot(req.user._id);

    res.status(200).json(await getValueHistory(req.user._id));
  } catch (error) {
    logger.error({ err: error }, 'Error fetching collection value history');
    res.status(500).json({ message: 'Internal server error' });
  }
}

export async function syncItemPrice(req: Request, res: Response) {
  try {
    if (!req.user) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    const { itemId } = req.params;
    const item = await CollectionItem.findOne({ _id: itemId, user: req.user._id })
      .populate<{ album: IAlbum }>('album');

    if (!item) {
      res.status(404).json({ message: 'Item not found in your collection' });
      return;
    }

    if (!item.album || !item.album.discogsId) {
      res.status(400).json({ message: 'Cannot sync price: No Discogs ID associated with this album' });
      return;
    }

    const stats = await getMarketplaceStats(item.album.discogsId, { forceRefresh: true });

    if (stats) {
      item.priceCache = {
        mint: stats.mint ?? undefined,
        nearMint: stats.nearMint ?? undefined,
        veryGoodPlus: stats.veryGoodPlus ?? undefined,
        veryGood: stats.veryGood ?? undefined,
        goodPlus: stats.goodPlus ?? undefined,
        good: stats.good ?? undefined,
        fair: stats.fair ?? undefined,
        poor: stats.poor ?? undefined,
        currency: stats.currency,
        updatedAt: new Date(),
      };
      await item.save();
      
      res.status(200).json({ 
        message: 'Price updated successfully', 
        priceCache: item.priceCache,
        value: getValueForItem(item)
      });
    } else {
      res.status(404).json({ message: 'No price data found for this album on Discogs' });
    }
  } catch (error) {
    logger.error({ err: error }, `Error syncing price for item ${req.params?.itemId}`);
    res.status(500).json({ message: 'Internal server error while syncing price' });
  }
}

export { fetchPriceForItem, getValueForItem };
