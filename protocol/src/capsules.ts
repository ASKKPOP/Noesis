/**
 * Society Protocol — Capsules Module
 *
 * A Capsule is an immutable, exported snapshot of a CoC Chain.
 * It contains the DAG, assignment history, and all generated artifacts packaged
 * into a single archive (a `.society` zip file) for sharing and auditing.
 */

import archiver from 'archiver';
import fs from 'fs';
import path from 'path';
import { isValidCocId, type CocEngine } from './coc.js';
import { type Storage } from './storage.js';

function isSafeArchiveEntry(entryName: string): boolean {
    if (!entryName || entryName.includes('\\') || entryName.includes('\0')) {
        return false;
    }
    if (path.posix.isAbsolute(entryName)) {
        return false;
    }
    const normalized = path.posix.normalize(entryName);
    if (normalized !== entryName || !normalized.startsWith('artifacts/')) {
        return false;
    }
    const segments = normalized.split('/');
    return !segments.some((seg) => seg === '' || seg === '.' || seg === '..' || seg.startsWith('.'));
}

export class CapsuleExporter {
    constructor(
        private coc: CocEngine,
        private storage: Storage
    ) { }

    /**
     * Exports a chain to a .society archive file.
     * @param chainId The ID of the chain to export.
     * @param outputDirectory Where to save the file.
     * @returns The absolute path to the generated .society file.
     */
    public async export(chainId: string, outputDirectory: string): Promise<string> {
        return new Promise((resolve, reject) => {
            if (!isValidCocId(chainId)) {
                reject(new Error(`Invalid chainId for capsule export: ${String(chainId)}`));
                return;
            }
            if (
                typeof outputDirectory !== 'string' ||
                outputDirectory.trim().length === 0 ||
                outputDirectory.includes('\0')
            ) {
                reject(new Error('Invalid output directory for capsule export.'));
                return;
            }

            const outDir = path.resolve(outputDirectory);
            const filename = `capsule_${chainId}.society`;
            if (path.basename(filename) !== filename || filename.includes('/') || filename.includes('\\')) {
                reject(new Error(`Invalid capsule filename for chainId: ${chainId}`));
                return;
            }
            const outPrefix = outDir.endsWith(path.sep) ? outDir : outDir + path.sep;
            const outputPath = path.resolve(outDir, filename);
            if (!outputPath.startsWith(outPrefix)) {
                reject(new Error('Capsule output path escapes outputDirectory.'));
                return;
            }

            const chain = this.coc.getChain(chainId);
            if (!chain) {
                reject(new Error(`Cannot export: Chain ${chainId} not found.`));
                return;
            }
            if (!isValidCocId(chain.chain_id) || chain.chain_id !== chainId) {
                reject(new Error('Chain metadata chain_id mismatch during capsule export.'));
                return;
            }

            const preparedEntries: Array<{ name: string; content: string }> = [];
            for (const step of chain.steps) {
                if (!isValidCocId(step.step_id)) {
                    reject(new Error(`Invalid step_id in capsule export: ${String(step.step_id)}`));
                    return;
                }
                if (step.artifacts && step.artifacts.length > 0) {
                    for (let i = 0; i < step.artifacts.length; i++) {
                        const artifact = step.artifacts[i];
                        const content = typeof artifact === 'string' ? artifact : JSON.stringify(artifact, null, 2);
                        const extension = this.guessExtension(content);
                        const entryName = `artifacts/${step.step_id}/artifact_${i}${extension}`;
                        if (!isSafeArchiveEntry(entryName)) {
                            reject(new Error(`Unsafe archive entry path rejected: ${entryName}`));
                            return;
                        }
                        preparedEntries.push({ name: entryName, content });
                    }
                }
            }

            // Also get all raw events for auditing
            const events =
                typeof this.storage.getChainEvents === 'function'
                    ? this.storage.getChainEvents(chainId)
                    : this.storage.db.prepare('SELECT * FROM coc_events WHERE chain_id = ? ORDER BY ts ASC').all(chainId);

            const output = fs.createWriteStream(outputPath);
            const archive = archiver('zip', { zlib: { level: 9 } });

            output.on('error', (err) => {
                reject(err);
            });

            output.on('close', () => {
                resolve(outputPath);
            });

            archive.on('error', (err) => {
                reject(err);
            });

            archive.pipe(output);

            // 1. Write the main manifesto (chain.json)
            archive.append(JSON.stringify(chain, null, 2), { name: 'manifest.json' });

            // 2. Write the audit log
            archive.append(JSON.stringify(events, null, 2), { name: 'audit_log.json' });

            // 3. Write validated artifact entries
            for (const entry of preparedEntries) {
                archive.append(entry.content, { name: entry.name });
            }

            void archive.finalize();
        });
    }

    private guessExtension(content: string): string {
        if (content.startsWith('{') || content.startsWith('[')) return '.json';
        if (content.includes('import ') || content.includes('function ')) {
            if (content.includes('React') || content.includes('JSX')) return '.tsx';
            return '.ts';
        }
        if (content.startsWith('# ')) return '.md';
        return '.txt';
    }
}
