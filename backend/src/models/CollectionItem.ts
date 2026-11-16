import mongoose, { Schema, Document } from "mongoose";

export interface IPriceCache {
  /** Price per condition grade from Discogs price_suggestions */
  mint?: number;
  nearMint?: number;
  veryGoodPlus?: number;
  veryGood?: number;
  goodPlus?: number;
  good?: number;
  fair?: number;
  poor?: number;
  currency: string;
  updatedAt?: Date;
}

export interface IFormatVerification {
  status: 'match' | 'mismatch' | 'unknown' | 'error';
  reasonCode?: string;
  detectedDiscogsFormat?: string;
  checkedAt?: Date;
  ignoredAt?: Date | null;
}

export interface ICoverOverride {
  source: 'discogs' | 'upload';
  url: string;
}

export const PURCHASE_CURRENCIES = ['CNY', 'HKD', 'JPY', 'USD', 'EUR', 'GBP', 'CAD', 'AUD', 'CHF', 'KRW', 'TWD', 'SGD'] as const;
export type PurchaseCurrency = typeof PURCHASE_CURRENCIES[number];

export interface ICollectionItem extends Document {
  user: mongoose.Types.ObjectId;
  album: mongoose.Types.ObjectId;
  format: {
    name: string;
    descriptions: string[];
    text: string;
  };
  mediaCondition?: string;
  sleeveCondition?: string;
  priceCache?: IPriceCache;
  formatVerification?: IFormatVerification | null;
  catno?: string;
  isbn?: string;
  purchasePrice?: number | null;
  purchaseCurrency?: PurchaseCurrency | null;
  coverOverride?: ICoverOverride | null;
  customFields?: Map<string, string>;
  addedAt: Date;
}

const priceCacheSchema = new Schema<IPriceCache>({
  mint: { type: Number, default: null },
  nearMint: { type: Number, default: null },
  veryGoodPlus: { type: Number, default: null },
  veryGood: { type: Number, default: null },
  goodPlus: { type: Number, default: null },
  good: { type: Number, default: null },
  fair: { type: Number, default: null },
  poor: { type: Number, default: null },
  currency: { type: String, default: 'USD' },
  updatedAt: { type: Date, default: null },
}, { _id: false });

const formatVerificationSchema = new Schema<IFormatVerification>({
  status: {
    type: String,
    enum: ['match', 'mismatch', 'unknown', 'error'],
    required: true,
  },
  reasonCode: { type: String, default: null },
  detectedDiscogsFormat: { type: String, default: null },
  checkedAt: { type: Date, default: null },
  ignoredAt: { type: Date, default: null },
}, { _id: false });

const coverOverrideSchema = new Schema<ICoverOverride>({
  source: {
    type: String,
    enum: ['discogs', 'upload'],
    required: true,
  },
  url: {
    type: String,
    required: true,
  },
}, { _id: false });

const collectionItemSchema = new Schema<ICollectionItem>({
  user: {
    type: Schema.Types.ObjectId,
    ref: "User",
    required: true,
  },
  album: {
    type: Schema.Types.ObjectId,
    ref: "Album",
    required: true,
  },
  format: {
    name: { type: String, required: true },
    descriptions: { type: [String], default: [] },
    text: { type: String, default: '' },
  },
  mediaCondition: {
    type: String,
    default: null,
  },
  sleeveCondition: {
    type: String,
    default: null,
  },
  priceCache: {
    type: priceCacheSchema,
    default: null,
  },
  formatVerification: {
    type: formatVerificationSchema,
    default: null,
  },
  catno: {
    type: String,
    default: '',
    trim: true,
    maxlength: 100,
  },
  isbn: {
    type: String,
    default: '',
    trim: true,
    maxlength: 32,
  },
  purchasePrice: {
    type: Number,
    default: null,
    min: 0,
    max: 1000000000,
  },
  purchaseCurrency: {
    type: String,
    enum: PURCHASE_CURRENCIES,
    default: null,
  },
  coverOverride: {
    type: coverOverrideSchema,
    default: null,
  },
  customFields: {
    type: Map,
    of: String,
    default: () => new Map(),
  },
  addedAt: {
    type: Date,
    default: Date.now,
  },
});

collectionItemSchema.index({ user: 1, catno: 1 });
collectionItemSchema.index({ user: 1, isbn: 1 });
// Every read starts from a user and orders by date added: the community feed,
// the latest additions per public collection, a shared collection's listing.
collectionItemSchema.index({ user: 1, addedAt: -1 });

const CollectionItem = mongoose.model<ICollectionItem>(
  "CollectionItem",
  collectionItemSchema
);
export default CollectionItem;
