-- Kinds for recycling and for corrections of material stock. Separate from the
-- next migration because PostgreSQL cannot use an enum value in the transaction
-- that adds it. Forward-only: an enum value cannot be removed again.
ALTER TYPE "BusinessKind" ADD VALUE IF NOT EXISTS 'RECYCLING';
ALTER TYPE "BusinessKind" ADD VALUE IF NOT EXISTS 'MATERIAL_ADJUSTMENT';
ALTER TYPE "BusinessKind" ADD VALUE IF NOT EXISTS 'MATERIAL_DAMAGE';
ALTER TYPE "BusinessKind" ADD VALUE IF NOT EXISTS 'MATERIAL_COUNT';
