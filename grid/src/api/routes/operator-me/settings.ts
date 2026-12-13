/**
 * Phase 39 — GET + PATCH /api/v1/operator/me/settings
 * Placeholder for Phase 40 Local AI config. Initial shape: { local_ai: null, _version: 1 }.
 * Phase 40 will extend this with Ollama model selection and temperature settings.
 * Policy: portal_session_required (D-39-05).
 */
import type { FastifyInstance } from 'fastify';
import type { GridServices } from '../../server.js';
import { operatorScope } from '../../preHandlers/operatorScope.js';
import {
    getSettings,
    updateSettings,
    type LocalAiSettings,
    type OperatorSettings,
} from '../../../operator/data/operator-settings-store.js';

export const MAX_MODEL_NAME_LENGTH = 128;
export const MIN_LOCAL_AI_TEMPERATURE = 0;
export const MAX_LOCAL_AI_TEMPERATURE = 2;
export const MIN_LOCAL_AI_MAX_TOKENS = 1;
export const MAX_LOCAL_AI_MAX_TOKENS = 131_072;

const ALLOWED_LOCAL_AI_KEYS: ReadonlySet<string> = new Set([
    'small_model',
    'primary_model',
    'large_model',
    'temperature',
    'max_tokens',
    '_version',
]);

function isValidModelName(v: unknown): v is string {
    return (
        typeof v === 'string' &&
        v.trim().length > 0 &&
        v.length <= MAX_MODEL_NAME_LENGTH &&
        !/[\r\n\0]/.test(v)
    );
}

/**
 * P-OPME-02: validate `PATCH /api/v1/operator/me/settings` request payload so malformed
 * types (such as `"local_ai": "abc"`, arrays, nulls, NaN/out-of-range numbers, or prototype keys)
 * are rejected with HTTP 400 before persisting to `operator_settings`.
 */
export function validateOperatorSettingsPatch(
    body: unknown,
): { ok: true; patch: Partial<OperatorSettings> } | { ok: false; error: 'invalid_settings' } {
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
        return { ok: false, error: 'invalid_settings' };
    }
    const raw = body as Record<string, unknown>;
    const patch: Partial<OperatorSettings> = {};

    for (const topKey of Object.keys(raw)) {
        if (!Object.hasOwn(raw, topKey)) continue;
        if (topKey === '_version') {
            if (raw[topKey] !== 2) return { ok: false, error: 'invalid_settings' };
            patch._version = 2;
            continue;
        }
        if (topKey !== 'local_ai') {
            return { ok: false, error: 'invalid_settings' };
        }
        const localAiRaw = raw['local_ai'];
        if (localAiRaw === null || typeof localAiRaw !== 'object' || Array.isArray(localAiRaw)) {
            return { ok: false, error: 'invalid_settings' };
        }
        const localObj = localAiRaw as Record<string, unknown>;
        const cleanLocal: Partial<LocalAiSettings> = {};
        for (const k of Object.keys(localObj)) {
            if (!Object.hasOwn(localObj, k)) continue;
            if (!ALLOWED_LOCAL_AI_KEYS.has(k)) {
                return { ok: false, error: 'invalid_settings' };
            }
            const val = localObj[k];
            if (k === 'small_model' || k === 'primary_model' || k === 'large_model') {
                if (!isValidModelName(val)) return { ok: false, error: 'invalid_settings' };
                cleanLocal[k] = val;
            } else if (k === 'temperature') {
                if (
                    typeof val !== 'number' ||
                    !Number.isFinite(val) ||
                    val < MIN_LOCAL_AI_TEMPERATURE ||
                    val > MAX_LOCAL_AI_TEMPERATURE
                ) {
                    return { ok: false, error: 'invalid_settings' };
                }
                cleanLocal.temperature = val;
            } else if (k === 'max_tokens') {
                if (
                    typeof val !== 'number' ||
                    !Number.isInteger(val) ||
                    val < MIN_LOCAL_AI_MAX_TOKENS ||
                    val > MAX_LOCAL_AI_MAX_TOKENS
                ) {
                    return { ok: false, error: 'invalid_settings' };
                }
                cleanLocal.max_tokens = val;
            } else if (k === '_version') {
                if (val !== 2) return { ok: false, error: 'invalid_settings' };
                cleanLocal._version = 2;
            }
        }
        patch.local_ai = cleanLocal as LocalAiSettings;
    }

    return { ok: true, patch };
}

export async function registerOperatorMeSettingsRoutes(
    app: FastifyInstance,
    services: GridServices,
): Promise<void> {
    app.get('/api/v1/operator/me/settings', async (req, reply) => {
        const operatorDid = await operatorScope(req, reply);
        if (!operatorDid) return; // 403 already sent

        const { pool, gridName } = services;
        if (!pool) return reply.code(503).send({ error: 'db_unavailable' });

        const settings = await getSettings(pool, gridName, operatorDid);
        return reply.code(200).send(settings);
    });

    app.patch<{ Body: Record<string, unknown> }>('/api/v1/operator/me/settings', async (req, reply) => {
        const operatorDid = await operatorScope(req, reply);
        if (!operatorDid) return; // 403 already sent

        const { pool, gridName } = services;
        if (!pool) return reply.code(503).send({ error: 'db_unavailable' });

        const validated = validateOperatorSettingsPatch(req.body);
        if (!validated.ok) {
            return reply.code(400).send({ error: validated.error });
        }

        const updated = await updateSettings(pool, gridName, operatorDid, validated.patch);
        return reply.code(200).send(updated);
    });
}
