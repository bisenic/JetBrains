Shape templates recorded with /calibrate (T2): one `<shape>.json` per ShapeId,
`{ "shape": ShapeId, "samples": Glyph[] }` (validated by `templateFileSchema` in `@sb/shared/data`).

The committed files are SYNTHETIC starters (`scripts/make-starter-templates.ts`, seed 1, at least 15 samples per shape and 2 per drawing variant,
covering the ways people really draw each shape: `SYNTHETIC_VARIANTS` in `packages/shared/src/recognizer/synthetic.ts`).
Replace them with real phone drawings: run `pnpm dev`, open `http://<LAN>:5173/calibrate` on a phone, and save
5-10 samples per shape per person. Delete a starter file first if you want only real samples for that shape.

Drawings that must NOT count as a shape (a mirrored `λ`, a straight `~`, `( )` for `{ }`, `[` for `Σ`) are not
templates: they are the recognizer's decoys, in `packages/shared/src/recognizer/decoys.ts`.
