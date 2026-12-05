Shape templates recorded with /calibrate (T2): one `<shape>.json` per ShapeId,
`{ "shape": ShapeId, "samples": Glyph[] }` (validated by `templateFileSchema` in `@sb/shared/data`).

The committed files are SYNTHETIC starters (`scripts/make-starter-templates.ts`, seed 1, 5 samples per shape).
Replace them with real phone drawings: run `pnpm dev`, open `http://<LAN>:5173/calibrate` on a phone, and save
5-10 samples per shape per person. Delete a starter file first if you want only real samples for that shape.
