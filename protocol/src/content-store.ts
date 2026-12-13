/**
 * Content-Addressed Block Store
 *
 * IPFS-inspired content-addressed storage for Society Protocol.
 * Uses blake3 hashing for CIDs and SQLite for block persistence.
 * Supports chunked file storage with Merkle-like manifests.
 *
 * Based on: IPFS (arXiv:1407.3561) — content-addressed blocks with CID-based retrieval
 */

import { readFileSync, writeFileSync } from 'fs';
import { basename } from 'path';
import { blake3 } from '@noble/hashes/blake3';
import { type Storage } from './storage.js';

// ─── Constants ──────────────────────────────────────────────────

export const BLOCK_SIZE = 256 * 1024; // 256KB per block
export const MAX_FILE_SIZE = 64 * 1024 * 1024; // 64MB maximum reassembled file size

function isValidBlake3Cid(value: unknown): value is string {
    if (typeof value !== 'string' || value.length !== 64) {
        return false;
    }
    for (let i = 0; i < 64; i++) {
        const ch = value.charCodeAt(i);
        const isDigit = ch >= 48 && ch <= 57;
        const isLowerHex = ch >= 97 && ch <= 102;
        if (!isDigit && !isLowerHex) {
            return false;
        }
    }
    return true;
}

function computeBlake3Cid(data: Uint8Array): string {
    return Buffer.from(blake3(data)).toString('hex');
}

function computeRootCid(blocks: ReadonlyArray<{ cid: string }>): string {
    const rootData = new TextEncoder().encode(blocks.map((b) => b.cid).join(':'));
    return computeBlake3Cid(rootData);
}

// ─── Types ──────────────────────────────────────────────────────

export interface FileManifest {
    rootCid: string;
    fileName: string;
    totalSize: number;
    blockSize: number;
    blocks: Array<{ cid: string; offset: number; size: number }>;
    mimeType?: string;
    createdAt: number;
    author: string; // DID
}

// ─── ContentStore ───────────────────────────────────────────────

export class ContentStore {
    private storage: Storage;
    private manifests = new Map<string, FileManifest>(); // rootCid → manifest

    constructor(storage: Storage) {
        this.storage = storage;
        this.ensureTable();
    }

    private ensureTable(): void {
        this.storage.db.exec(`
            CREATE TABLE IF NOT EXISTS content_blocks (
                cid TEXT PRIMARY KEY,
                data BLOB NOT NULL,
                size INTEGER NOT NULL,
                created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
            );
            CREATE TABLE IF NOT EXISTS file_manifests (
                root_cid TEXT PRIMARY KEY,
                manifest TEXT NOT NULL,
                created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
            );
        `);
    }

    /**
     * Store a data block, returning its CID (blake3 hash).
     */
    async put(data: Uint8Array): Promise<string> {
        const cid = computeBlake3Cid(data);

        // Idempotent: skip if already stored
        const existing = this.storage.db
            .prepare('SELECT cid FROM content_blocks WHERE cid = ?')
            .get(cid);
        if (!existing) {
            this.storage.db
                .prepare('INSERT INTO content_blocks (cid, data, size) VALUES (?, ?, ?)')
                .run(cid, Buffer.from(data), data.byteLength);
        }

        return cid;
    }

    /**
     * Retrieve a block by CID.
     */
    async get(cid: string): Promise<Uint8Array | null> {
        const row = this.storage.db
            .prepare('SELECT data FROM content_blocks WHERE cid = ?')
            .get(cid) as { data: Buffer } | undefined;

        return row ? new Uint8Array(row.data) : null;
    }

    /**
     * Check if a block exists locally.
     */
    has(cid: string): boolean {
        const row = this.storage.db
            .prepare('SELECT 1 FROM content_blocks WHERE cid = ?')
            .get(cid);
        return !!row;
    }

    /**
     * Store a file from disk, chunking into blocks.
     * Returns a manifest describing all blocks.
     */
    async storeFile(filePath: string, author: string): Promise<FileManifest> {
        const fileData = readFileSync(filePath);
        return this.storeBuffer(fileData, basename(filePath), author);
    }

    /**
     * Store raw buffer data, chunking into blocks.
     */
    async storeBuffer(data: Buffer | Uint8Array, fileName: string, author: string): Promise<FileManifest> {
        const buf = Buffer.from(data);
        if (buf.byteLength > MAX_FILE_SIZE) {
            throw new Error(`File size ${buf.byteLength} exceeds MAX_FILE_SIZE (${MAX_FILE_SIZE})`);
        }
        const blocks: FileManifest['blocks'] = [];

        for (let offset = 0; offset < buf.byteLength; offset += BLOCK_SIZE) {
            const chunk = new Uint8Array(buf.subarray(offset, Math.min(offset + BLOCK_SIZE, buf.byteLength)));
            const cid = await this.put(chunk);
            blocks.push({ cid, offset, size: chunk.byteLength });
        }

        // Root CID = hash of all block CIDs concatenated
        const rootCid = computeRootCid(blocks);

        const manifest: FileManifest = {
            rootCid,
            fileName,
            totalSize: buf.byteLength,
            blockSize: BLOCK_SIZE,
            blocks,
            createdAt: Date.now(),
            author,
        };

        // Persist manifest
        this.manifests.set(rootCid, manifest);
        this.storage.db
            .prepare('INSERT OR REPLACE INTO file_manifests (root_cid, manifest) VALUES (?, ?)')
            .run(rootCid, JSON.stringify(manifest));

        return manifest;
    }

    /**
     * Validate manifest bounds, contiguous block layout, and rootCid Merkle integrity.
     */
    validateManifest(manifest: FileManifest): void {
        if (!manifest || typeof manifest !== 'object') {
            throw new Error('Invalid file manifest');
        }
        if (!isValidBlake3Cid(manifest.rootCid)) {
            throw new Error('Invalid manifest rootCid');
        }
        if (
            typeof manifest.totalSize !== 'number' ||
            !Number.isInteger(manifest.totalSize) ||
            manifest.totalSize < 0 ||
            manifest.totalSize > MAX_FILE_SIZE
        ) {
            throw new Error(`Manifest totalSize out of bounds (0..${MAX_FILE_SIZE}): ${String(manifest.totalSize)}`);
        }
        if (
            typeof manifest.blockSize !== 'number' ||
            !Number.isInteger(manifest.blockSize) ||
            manifest.blockSize <= 0 ||
            manifest.blockSize > MAX_FILE_SIZE
        ) {
            throw new Error('Invalid manifest blockSize');
        }
        if (!Array.isArray(manifest.blocks)) {
            throw new Error('Invalid manifest blocks list');
        }

        let expectedOffset = 0;
        for (const block of manifest.blocks) {
            if (!block || typeof block !== 'object' || !isValidBlake3Cid(block.cid)) {
                throw new Error('Invalid block CID in manifest');
            }
            if (
                typeof block.offset !== 'number' ||
                !Number.isInteger(block.offset) ||
                block.offset < 0 ||
                block.offset !== expectedOffset
            ) {
                throw new Error(
                    `Non-contiguous or negative block offset: expected ${expectedOffset}, got ${String(block.offset)}`
                );
            }
            if (
                typeof block.size !== 'number' ||
                !Number.isInteger(block.size) ||
                block.size <= 0 ||
                block.offset + block.size > manifest.totalSize
            ) {
                throw new Error(`Invalid block size ${String(block.size)} at offset ${block.offset}`);
            }
            expectedOffset = block.offset + block.size;
        }

        if (expectedOffset !== manifest.totalSize) {
            throw new Error(
                `Manifest blocks sum (${expectedOffset}) does not match totalSize (${manifest.totalSize})`
            );
        }

        const expectedRootCid = computeRootCid(manifest.blocks);
        if (expectedRootCid !== manifest.rootCid) {
            throw new Error(
                `Manifest rootCid integrity mismatch: expected ${expectedRootCid}, got ${manifest.rootCid}`
            );
        }
    }

    /**
     * Reassemble a file from its manifest.
     * All blocks must be locally available and pass byte-length + blake3 CID verification.
     */
    async retrieveFile(manifest: FileManifest): Promise<Uint8Array> {
        this.validateManifest(manifest);
        const result = Buffer.alloc(manifest.totalSize);

        for (const block of manifest.blocks) {
            const data = await this.get(block.cid);
            if (!data) {
                throw new Error(`Missing block ${block.cid} for file ${manifest.fileName}`);
            }
            if (data.byteLength !== block.size) {
                throw new Error(
                    `Block size mismatch for ${block.cid}: expected ${block.size}, got ${data.byteLength}`
                );
            }
            const actualCid = computeBlake3Cid(data);
            if (actualCid !== block.cid) {
                throw new Error(
                    `Block CID integrity mismatch for ${block.cid}: got ${actualCid}`
                );
            }
            Buffer.from(data.buffer, data.byteOffset, data.byteLength).copy(result, block.offset);
        }

        return new Uint8Array(result);
    }

    /**
     * Save reassembled file to disk.
     */
    async saveFile(manifest: FileManifest, outputPath: string): Promise<void> {
        const data = await this.retrieveFile(manifest);
        writeFileSync(outputPath, data);
    }

    /**
     * Get a manifest by root CID.
     */
    getManifest(rootCid: string): FileManifest | null {
        if (this.manifests.has(rootCid)) {
            return this.manifests.get(rootCid)!;
        }

        const row = this.storage.db
            .prepare('SELECT manifest FROM file_manifests WHERE root_cid = ?')
            .get(rootCid) as { manifest: string } | undefined;

        if (row) {
            const manifest = JSON.parse(row.manifest) as FileManifest;
            this.manifests.set(rootCid, manifest);
            return manifest;
        }

        return null;
    }

    /**
     * List all stored file manifests.
     */
    listFiles(): FileManifest[] {
        const rows = this.storage.db
            .prepare('SELECT manifest FROM file_manifests ORDER BY created_at DESC')
            .all() as Array<{ manifest: string }>;

        return rows.map(r => JSON.parse(r.manifest) as FileManifest);
    }

    /**
     * List missing blocks for a manifest (for fetching from peers).
     */
    getMissingBlocks(manifest: FileManifest): string[] {
        return manifest.blocks
            .filter(b => !this.has(b.cid))
            .map(b => b.cid);
    }

    /**
     * Store a manifest received from a peer (without blocks).
     */
    addRemoteManifest(manifest: FileManifest): void {
        this.validateManifest(manifest);
        this.manifests.set(manifest.rootCid, manifest);
        this.storage.db
            .prepare('INSERT OR REPLACE INTO file_manifests (root_cid, manifest) VALUES (?, ?)')
            .run(manifest.rootCid, JSON.stringify(manifest));
    }
}
