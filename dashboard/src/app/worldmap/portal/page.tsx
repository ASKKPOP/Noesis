import PortalGridMap from './PortalGridMap';

/**
 * /worldmap/portal — the Portal's map of every Grid (D-V3-41): stations above a body, the Grid picker,
 * each Grid's description, public / private with a lock. It was the front page until 2026-11-28, when the
 * front page became the Grid Station View of Genesis as the crew built it (D-V3-46).
 */
export default function PortalWorldmapPage() {
    return <PortalGridMap />;
}
