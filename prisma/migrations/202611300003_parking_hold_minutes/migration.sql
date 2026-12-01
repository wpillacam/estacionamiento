ALTER TABLE "ParkingLot"
  ADD COLUMN "holdMinutes" INTEGER NOT NULL DEFAULT 5,
  ADD CONSTRAINT "ParkingLot_holdMinutes_check" CHECK ("holdMinutes" BETWEEN 1 AND 30);
