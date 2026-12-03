-- Deteksi monitor ganda (layar diperluas) selama ujian
ALTER TABLE "exams" ADD COLUMN "blockMultiScreen" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "attempts" ADD COLUMN "multiScreenAt" TIMESTAMP(3);
