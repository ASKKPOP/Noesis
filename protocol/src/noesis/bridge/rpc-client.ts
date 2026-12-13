/**
 * JSON-RPC client — connects to Python brain via Unix socket.
 *
 * Uses newline-delimited JSON over a Unix domain socket.
 * Each request is a single line, each response is a single line.
 */

import { createConnection, Socket } from 'net';
import type { RPCRequest, RPCResponse } from './types.js';

export const DEFAULT_MAX_RPC_BUFFER_BYTES = 4 * 1024 * 1024;
export const DEFAULT_MAX_RPC_PENDING = 1_024;

export interface RPCClientConfig {
    socketPath: string;
    timeoutMs?: number;       // Default: 30000
    reconnectMs?: number;     // Default: 1000
    maxBufferBytes?: number;  // Default: 4 MiB
    maxPending?: number;      // Default: 1024
}

export class RPCClient {
    private socket: Socket | null = null;
    private isReady = false;
    private readonly socketPath: string;
    private readonly timeoutMs: number;
    private readonly reconnectMs: number;
    private readonly maxBufferBytes: number;
    private readonly maxPending: number;
    private requestId = 0;
    private pending = new Map<number, {
        resolve: (value: unknown) => void;
        reject: (reason: Error) => void;
        timer: ReturnType<typeof setTimeout>;
    }>();
    private buffer = '';

    constructor(config: RPCClientConfig) {
        this.socketPath = config.socketPath;
        this.timeoutMs = config.timeoutMs ?? 30000;
        this.reconnectMs = config.reconnectMs ?? 1000;
        this.maxBufferBytes =
            typeof config.maxBufferBytes === 'number' &&
            Number.isFinite(config.maxBufferBytes) &&
            config.maxBufferBytes >= 1
                ? Math.floor(config.maxBufferBytes)
                : DEFAULT_MAX_RPC_BUFFER_BYTES;
        this.maxPending =
            typeof config.maxPending === 'number' &&
            Number.isFinite(config.maxPending) &&
            config.maxPending >= 1
                ? Math.floor(config.maxPending)
                : DEFAULT_MAX_RPC_PENDING;
    }

    async connect(): Promise<void> {
        if (this.socket && !this.socket.destroyed && this.isReady) {
            return;
        }
        if (this.socket) {
            const oldSocket = this.socket;
            this.socket = null;
            this.isReady = false;
            this.buffer = '';
            this.rejectAllPending(new Error('Reconnecting RPC socket'));
            oldSocket.removeAllListeners();
            oldSocket.destroy();
        }

        return new Promise((resolve, reject) => {
            let settled = false;
            const sock = createConnection(this.socketPath);
            this.socket = sock;
            this.buffer = '';

            sock.on('connect', () => {
                this.isReady = true;
                settled = true;
                resolve();
            });

            sock.on('data', (data: Buffer | string) => {
                this.handleSocketData(sock, data);
            });

            sock.on('error', (err) => {
                if (!settled) {
                    settled = true;
                    this.isReady = false;
                    if (this.socket === sock) {
                        this.socket = null;
                    }
                    reject(err);
                }
            });

            sock.on('close', () => {
                this.isReady = false;
                this.buffer = '';
                this.rejectAllPending(new Error('Connection closed'));
                if (this.socket === sock) {
                    this.socket = null;
                }
            });
        });
    }

    async call(method: string, params?: object): Promise<unknown> {
        if (!this.socket || this.socket.destroyed) {
            throw new Error('Not connected to brain');
        }
        if (this.pending.size >= this.maxPending) {
            throw new Error(`RPC maxPending (${this.maxPending}) exceeded`);
        }

        const id = ++this.requestId;
        const request: RPCRequest = {
            jsonrpc: '2.0',
            method,
            params,
            id,
        };

        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(id);
                reject(new Error(`RPC timeout: ${method} (${this.timeoutMs}ms)`));
            }, this.timeoutMs);

            this.pending.set(id, { resolve, reject, timer });

            const line = JSON.stringify(request) + '\n';
            this.socket!.write(line);
        });
    }

    notify(method: string, params?: object): void {
        if (!this.socket || this.socket.destroyed) return;

        const request: RPCRequest = {
            jsonrpc: '2.0',
            method,
            params,
        };
        // No id = notification (fire-and-forget)
        this.socket.write(JSON.stringify(request) + '\n');
    }

    disconnect(): void {
        this.isReady = false;
        this.buffer = '';
        this.rejectAllPending(new Error('Connection closed'));
        if (this.socket) {
            const sock = this.socket;
            this.socket = null;
            sock.end();
        }
    }

    get connected(): boolean {
        return this.socket !== null && !this.socket.destroyed;
    }

    get pendingCount(): number {
        return this.pending.size;
    }

    get bufferedBytes(): number {
        return Buffer.byteLength(this.buffer, 'utf8');
    }

    private handleSocketData(sock: Pick<Socket, 'destroy'>, data: Buffer | string): void {
        const chunkBytes = typeof data === 'string'
            ? Buffer.byteLength(data, 'utf8')
            : data.length;
        const currentBytes = Buffer.byteLength(this.buffer, 'utf8');
        if (currentBytes + chunkBytes > this.maxBufferBytes) {
            this.buffer = '';
            this.isReady = false;
            this.rejectAllPending(new Error('RPC frame exceeded maxBufferBytes'));
            if (this.socket === sock) {
                this.socket = null;
            }
            sock.destroy();
            return;
        }

        this.buffer += typeof data === 'string' ? data : data.toString('utf8');
        this.processBuffer();
    }

    private rejectAllPending(error: Error): void {
        for (const [, entry] of this.pending) {
            clearTimeout(entry.timer);
            entry.reject(error);
        }
        this.pending.clear();
    }

    private processBuffer(): void {
        const lines = this.buffer.split('\n');
        // Keep the last incomplete line in the buffer
        this.buffer = lines.pop() || '';

        for (const line of lines) {
            if (!line.trim()) continue;
            try {
                const response: RPCResponse = JSON.parse(line);
                this.handleResponse(response);
            } catch {
                // Ignore malformed JSON response line
            }
        }
    }

    private handleResponse(response: RPCResponse): void {
        if (response.id == null) return; // Notification response, ignore

        const id = typeof response.id === 'string' ? parseInt(response.id, 10) : response.id;
        const entry = this.pending.get(id);
        if (!entry) return;

        clearTimeout(entry.timer);
        this.pending.delete(id);

        if (response.error) {
            entry.reject(new Error(`[${response.error.code}] ${response.error.message}`));
        } else {
            entry.resolve(response.result);
        }
    }
}
