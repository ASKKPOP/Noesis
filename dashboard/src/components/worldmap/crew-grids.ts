/**
 * The Grids the crew view's camera can go to (D-V3-46): Genesis, the station the Grid Builder Crew
 * built, and the Moon and Mars Grids, drawn far from it as they are — forming, empty, awaiting
 * charter: no Polis yet, nothing built. The map's Grid buttons and a click on Moon or Mars move the
 * camera; nothing else does. Property P-CREWGRIDS-01 (verification/PROPERTIES.md); the Rust side is
 * viz-rs/src/crew_grids.rs.
 */

export const CREW_GRIDS = ['genesis', 'moon', 'mars'] as const;
export type CrewGrid = (typeof CREW_GRIDS)[number];

/** P-CREWGRIDS-01: the Grid an input names — only 'genesis', 'moon' or 'mars'; anything else is null. */
export function gridTarget(input: unknown): CrewGrid | null {
    return input === 'genesis' || input === 'moon' || input === 'mars' ? input : null;
}

/** P-CREWGRIDS-01: where the camera aims after `input`: that Grid, or where it was. */
export const aimAfter = (current: CrewGrid, input: unknown): CrewGrid => gridTarget(input) ?? current;

/** The button name. */
export const gridLabel = (g: CrewGrid): string => (g === 'genesis' ? 'Genesis' : g === 'moon' ? 'Moon' : 'Mars');

/** What the side panel says about a forming Grid (null for Genesis): never that anything is built there. */
export const formingText = (g: CrewGrid): string | null =>
    g === 'genesis' ? null : `${gridLabel(g)} Grid — empty, awaiting charter. No Polis yet; nothing is built.`;
