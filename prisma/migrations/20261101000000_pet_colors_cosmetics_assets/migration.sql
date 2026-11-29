-- Colores personalizables de la mascota (la app ya los envía).
ALTER TABLE "Pet" ADD COLUMN IF NOT EXISTS "bodyColor" TEXT;
ALTER TABLE "Pet" ADD COLUMN IF NOT EXISTS "healthColor" TEXT;
ALTER TABLE "Pet" ADD COLUMN IF NOT EXISTS "hungerColor" TEXT;
ALTER TABLE "Pet" ADD COLUMN IF NOT EXISTS "happinessColor" TEXT;

-- Monedas para comprar cosméticos. Se regalan 500 a las cuentas existentes.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "coins" INTEGER NOT NULL DEFAULT 500;

-- El GLB se guarda en la base para que funcione en Vercel sin disco persistente.
ALTER TABLE "Asset" ADD COLUMN IF NOT EXISTS "data" BYTEA;
ALTER TABLE "Asset" ADD COLUMN IF NOT EXISTS "mimeType" TEXT;
ALTER TABLE "Asset" ADD COLUMN IF NOT EXISTS "size" INTEGER;

-- Forma de obtener cada prenda y cómo se ancla al modelo base.
ALTER TABLE "Item" ADD COLUMN IF NOT EXISTS "unlockType" TEXT NOT NULL DEFAULT 'PURCHASE';
ALTER TABLE "Item" ADD COLUMN IF NOT EXISTS "requiredLanguage" TEXT;
ALTER TABLE "Item" ADD COLUMN IF NOT EXISTS "transform" JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE "Item" ADD COLUMN IF NOT EXISTS "isActive" BOOLEAN NOT NULL DEFAULT true;
