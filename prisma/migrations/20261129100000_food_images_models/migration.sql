ALTER TABLE "Food"
  ADD COLUMN IF NOT EXISTS "assetId" INTEGER;

ALTER TABLE "Food"
  DROP COLUMN IF EXISTS "price";

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'Food_assetId_fkey'
  ) THEN
    ALTER TABLE "Food"
      ADD CONSTRAINT "Food_assetId_fkey"
      FOREIGN KEY ("assetId") REFERENCES "Asset"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
