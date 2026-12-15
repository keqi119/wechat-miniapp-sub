CREATE TABLE "LuxuryCatalogSetting" (
    "line" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "visible" BOOLEAN NOT NULL,
    "recommended" BOOLEAN NOT NULL,
    "sortOrder" INTEGER NOT NULL,
    "updatedBy" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "LuxuryCatalogSetting_pkey" PRIMARY KEY ("line", "subjectId"),
    CONSTRAINT "LuxuryCatalogSetting_line" CHECK ("line" IN ('MAINCAR','DRAW')),
    CONSTRAINT "LuxuryCatalogSetting_revision" CHECK ("revision" >= 1),
    CONSTRAINT "LuxuryCatalogSetting_sort" CHECK ("sortOrder" BETWEEN 0 AND 9999)
);
