CREATE TABLE "LuxuryModelAlbum" (
 "id" TEXT PRIMARY KEY,
 "modelIds" TEXT[] NOT NULL,
 "revision" INTEGER NOT NULL DEFAULT 0,
 "draft" JSONB,
 "published" JSONB,
 "publishedAt" TIMESTAMP(3),
 "publishedRevision" INTEGER,
 "updatedBy" TEXT NOT NULL,
 "updatedAt" TIMESTAMP(3) NOT NULL,
 CHECK ("revision" >= 0),
 CHECK (("published" IS NULL AND "publishedAt" IS NULL AND "publishedRevision" IS NULL)
   OR ("published" IS NOT NULL AND "publishedAt" IS NOT NULL AND "publishedRevision" IS NOT NULL AND "publishedRevision" BETWEEN 1 AND "revision"))
);

CREATE TABLE "LuxuryAlbumImage" (
 "id" TEXT PRIMARY KEY,
 "scopeKey" TEXT NOT NULL,
 "sha256" TEXT NOT NULL,
 "name" TEXT NOT NULL,
 "mimeType" TEXT NOT NULL CHECK ("mimeType" IN ('image/jpeg','image/png')),
 "size" INTEGER NOT NULL CHECK ("size" BETWEEN 1 AND 5242880),
 "storagePath" TEXT NOT NULL,
 "createdBy" TEXT NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "LuxuryAlbumImage_scopeKey_sha256_key" ON "LuxuryAlbumImage"("scopeKey","sha256");
