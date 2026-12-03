# Genesis space definitions (research, 2026-12-03)

Private working material behind `docs/reports/genesis-space-definitions-2026-12-03.html`.

- `research-and-synthesis.json`: the 10 research reports (`found`) and the lead designer's synthesis (`syn`).
- `gen.py`: deterministic generator. Writes `defs.json` (156 definitions) from the synthesis plus `parcels156` inventory. Uses an FNV-1a seed per parcel and checks unique signatures and neighbour difference.
- `defs.json`: the 156 generated definitions (proposal; not in the Genesis model).
- `demo.js`, `report.py`: the report's renderer and page writer.

Status: proposal. Nothing is landed in the builder repo or published. A new file kind or new part kinds need the `first` session's ok first.
