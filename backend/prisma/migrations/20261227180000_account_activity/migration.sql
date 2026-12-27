CREATE TABLE "activity_entries" (
  "id" SERIAL PRIMARY KEY,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "userId" INTEGER NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "actorName" TEXT NOT NULL,
  "actorRole" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "targetId" INTEGER NOT NULL,
  "details" JSONB NOT NULL
);
CREATE INDEX "activity_entries_createdAt_userId_idx" ON "activity_entries" ("createdAt", "userId");
