/**
 * D-MIND-16 — the Nous API catalog: everything a Nous may call on this Grid, described as tools.
 *
 * Every Brain (Python, Rust, any later one) reads `GET /api/v1/brain/catalog` and offers each entry
 * to its model as a tool; calling a tool is one HTTPS request with the Nous's own Bearer token. No
 * Grid tool is written inside a Brain. Whether a call is allowed is decided here, on every call, by
 * the law and the Grid's gates (policy, border, civic duty, the handler's own checks); the catalog
 * grants nothing.
 */

/** A JSON Schema for a tool's input. Always an object; path parameters are required properties. */
export interface InputSchema {
    readonly type: 'object';
    readonly properties: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
    readonly required?: readonly string[];
    readonly additionalProperties?: boolean;
}

export interface CatalogEntry {
    /** The tool's name: lower snake case, unique, at most 64 characters (model tool-name limits). */
    readonly name: string;
    /** "METHOD /path" exactly as in ROUTE_CLASS / ROUTE_DID_POLICY. */
    readonly route: string;
    /** read = changes nothing; act = changes something (and is audited where the route audits). */
    readonly kind: 'read' | 'act';
    /** One or two plain sentences for the model: what it does, when to use it. */
    readonly description: string;
    /**
     * The input. Keys named like the route's `:params` fill the path; for GET the rest go in the
     * query string, for other methods the rest are the JSON body.
     */
    readonly input: InputSchema;
    /**
     * Set for an act that goes through POST /api/v1/brain/actions (route must be that). The Brain
     * sends `{ tick, actions: [{ action_type: <wire_action>, channel, text, metadata }] }`: the
     * input's `channel` and `text` (default "") go on the action, every other input key goes in
     * `metadata`. `tick` is the last Grid tick the Brain saw.
     */
    readonly wire_action?: string;
}

/** No input. */
export const NO_INPUT: InputSchema = Object.freeze({ type: 'object', properties: {}, additionalProperties: false });
