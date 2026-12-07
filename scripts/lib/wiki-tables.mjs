/**
 * Finds wiki table rows with more cells than their header. MkDocs (Python-Markdown's `tables`
 * extension) drops the extra cells without a warning, so their text never reaches the page.
 *
 * `splitCells` is a port of that extension's `TableProcessor._split`: a pipe splits unless it is
 * written `\|` or sits inside a backtick code span. P-WIKITBL-01…03, verification/PROPERTIES.md.
 */

const TOKEN = /(\\\\)|(\\`+)|(`+)|(\\\|)|(\|)/g;

export function splitCells(row) {
    const ticks = []; // { size: length a closer is matched by, opens: length this run opens, start, end }
    const pipes = [];
    for (const m of row.matchAll(TOKEN)) {
        const end = m.index + m[0].length - 1;
        if (m[2]) ticks.push({ size: m[2].length - 1, opens: m[2].length - 2, start: m.index, end });
        else if (m[3]) ticks.push({ size: m[3].length, opens: m[3].length, start: m.index, end });
        else if (m[5]) pipes.push(m.index);
    }
    const code = [];
    for (let i = 0; i < ticks.length; i++) {
        if (ticks[i].opens === 0) continue;
        const j = ticks.findIndex((t, k) => k > i && t.size === ticks[i].opens);
        if (j === -1) continue;
        code.push([ticks[i].start, ticks[j].end]);
        i = j;
    }
    const cells = [];
    let from = 0;
    for (const p of pipes) {
        if (code.some(([a, b]) => a <= p && p <= b)) continue;
        cells.push(row.slice(from, p));
        from = p + 1;
    }
    cells.push(row.slice(from));
    return cells;
}

const END_BORDER = /(?<!\\)(?:\\\\)*\|$/;
const DELIMITER = /^\|?[ \t]*:?-+:?[ \t]*(\|[ \t]*:?-+:?[ \t]*)*\|?$/;
const FENCE = /^(`{3,}|~{3,})/;

/** A line without indentation and block-quote markers. */
const bare = (line) => line.replace(/^(\s*>)*\s*/, '').trimEnd();

/** The cells of one table line; the outer border is removed only if the header has one. */
function rowCells(line, bordered) {
    return splitCells(bordered ? line.replace(/^\|/, '').replace(END_BORDER, '') : line);
}

/** Every table row of a Markdown page that has more cells than its header. Line numbers are 1-based. */
export function findOverflowRows(markdown) {
    const lines = markdown.split('\n').map(bare);
    const found = [];
    let fence = null;
    for (let i = 0; i < lines.length; i++) {
        const mark = lines[i].match(FENCE)?.[1];
        if (fence) {
            if (mark && mark.startsWith(fence) && lines[i] === mark) fence = null;
            continue;
        }
        if (mark) { fence = mark; continue; }

        const header = lines[i];
        const delimiter = lines[i + 1] ?? '';
        if (!header.includes('|') || !delimiter.includes('|') || !DELIMITER.test(delimiter)) continue;
        const bordered = header.startsWith('|') || END_BORDER.test(header);
        const columns = rowCells(header, bordered).length;
        if (rowCells(delimiter, bordered).length !== columns) continue;

        let j = i + 2;
        for (; j < lines.length && lines[j] && !lines[j].startsWith('#') && !FENCE.test(lines[j]); j++) {
            const cells = rowCells(lines[j], bordered).length;
            if (cells > columns) found.push({ line: j + 1, columns, cells });
        }
        i = j - 1;
    }
    return found;
}
