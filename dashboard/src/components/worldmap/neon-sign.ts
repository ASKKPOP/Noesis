/**
 * neon-sign — the station's neon signage (512×128) and the district's name labels, drawn
 * on a canvas. Shared by both renderers: the three.js scenes make sprites of them, the Bevy
 * scenes (viz-rs) ask for their pixels through `renderSign` / `renderLabel`.
 */
export function drawNeonSign(text: string, hex: number): HTMLCanvasElement {
    const c = document.createElement('canvas'); c.width = 512; c.height = 128;
    const x = c.getContext('2d')!; const col = '#' + hex.toString(16).padStart(6, '0');
    x.shadowColor = col; x.shadowBlur = 26; x.strokeStyle = col; x.lineWidth = 5;
    x.beginPath(); (x as CanvasRenderingContext2D).roundRect(14, 18, 484, 92, 18); x.stroke();
    x.font = 'bold 52px "DM Sans","Inter Tight",sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillStyle = col; x.fillText(text, 256, 66);
    return c;
}

/** A name label or act sign over a Nous in the district: text on a dark plate. */
/**
 * A name label of the crew view, as the crew viewer draws them (generate.ts `.lbl`): a small dot at
 * the left — the anchor — then the name with a dark halo, so it reads over Earth; no box. Height is
 * `size + 12`; the dot's centre is `height / 2` from the left edge (viz-rs/src/crew.rs places it there).
 */
export function drawCrewLabel(text: string, size: number, color: string): HTMLCanvasElement {
    const c = document.createElement('canvas'); const ctx = c.getContext('2d')!;
    const h = size + 12, dot = Math.max(3, Math.round(size * 0.22)), x0 = h / 2 + dot + 6;
    ctx.font = `600 ${size}px "DM Sans","Inter Tight",sans-serif`; c.width = Math.ceil(x0 + ctx.measureText(text).width + 6); c.height = h;
    ctx.font = `600 ${size}px "DM Sans","Inter Tight",sans-serif`; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    ctx.fillStyle = color; ctx.beginPath(); ctx.arc(h / 2, h / 2, dot, 0, Math.PI * 2); ctx.fill();
    ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(3, size * 0.22); ctx.strokeStyle = 'rgba(0,0,0,.85)';
    ctx.shadowColor = '#000'; ctx.shadowBlur = size * 0.25; ctx.strokeText(text, x0, h / 2 + 1);
    ctx.shadowBlur = 0; ctx.fillText(text, x0, h / 2 + 1);
    return c;
}

export function drawLabel(text: string, size: number, color: string): HTMLCanvasElement {
    const c = document.createElement('canvas'); const ctx = c.getContext('2d')!;
    ctx.font = `600 ${size}px "DM Sans","Inter Tight",sans-serif`; c.width = Math.ceil(ctx.measureText(text).width) + 24; c.height = size + 20;
    ctx.font = `600 ${size}px "DM Sans","Inter Tight",sans-serif`; ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(2,6,16,.72)'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = color; ctx.fillText(text, c.width / 2, c.height / 2 + 1);
    return c;
}
