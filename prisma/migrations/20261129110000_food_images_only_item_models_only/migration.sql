ALTER TABLE "Food"
  DROP CONSTRAINT IF EXISTS "Food_assetId_fkey";

ALTER TABLE "Food"
  DROP COLUMN IF EXISTS "assetId";

UPDATE "Item"
SET "imageUrl" = NULL;
