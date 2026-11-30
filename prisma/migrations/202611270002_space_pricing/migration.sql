-- CreateEnum
CREATE TYPE "SpaceType" AS ENUM ('AUTO', 'MOTO', 'CAMIONETA', 'DISCAPACITADO');

-- CreateEnum
CREATE TYPE "SpaceRoof" AS ENUM ('CON_TECHO', 'SIN_TECHO');

-- CreateEnum
CREATE TYPE "SpaceLocation" AS ENUM ('INTERIOR', 'EXTERIOR');

-- CreateEnum
CREATE TYPE "SpaceState" AS ENUM ('LIBRE', 'OCUPADO', 'RESERVADO');

-- CreateEnum
CREATE TYPE "PriceType" AS ENUM ('FIJO_POR_HORA', 'PORCENTAJE', 'MONTO_EXTRA');

-- AlterTable
ALTER TABLE "ParkingLot" ADD COLUMN     "precioBaseAuto" DECIMAL(10,2),
ADD COLUMN     "precioBaseMoto" DECIMAL(10,2),
ADD COLUMN     "precioDiaCompleto" DECIMAL(10,2),
ADD COLUMN     "precioMensual" DECIMAL(10,2),
ADD COLUMN     "precioMinimoReserva" DECIMAL(10,2);

-- AlterTable
ALTER TABLE "Reservation" ADD COLUMN     "parkingSpaceId" TEXT;

-- AlterTable
ALTER TABLE "EventPricing" ADD COLUMN     "estaActivo" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "multiplicador" DECIMAL(8,3);

-- CreateTable
CREATE TABLE "ParkingSpace" (
    "id" TEXT NOT NULL,
    "parkingLotId" TEXT NOT NULL,
    "codigo" TEXT NOT NULL,
    "tipo" "SpaceType" NOT NULL,
    "techo" "SpaceRoof" NOT NULL,
    "ubicacion" "SpaceLocation" NOT NULL,
    "estado" "SpaceState" NOT NULL DEFAULT 'LIBRE',
    "precioHoraOverride" DECIMAL(10,2),

    CONSTRAINT "ParkingSpace_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PricingRule" (
    "id" TEXT NOT NULL,
    "parkingLotId" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "prioridad" INTEGER NOT NULL,
    "aplicaA_tipo" "SpaceType",
    "aplicaA_techo" "SpaceRoof",
    "aplicaA_ubicacion" "SpaceLocation",
    "tipoPrecio" "PriceType" NOT NULL,
    "valor" DECIMAL(10,2) NOT NULL,
    "horarioInicio" TEXT,
    "horarioFin" TEXT,
    "diasSemana" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "fechaInicio" TIMESTAMP(3),
    "fechaFin" TIMESTAMP(3),
    "estaActiva" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PricingRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PriceHistory" (
    "id" TEXT NOT NULL,
    "reservationId" TEXT NOT NULL,
    "parkingSpaceId" TEXT NOT NULL,
    "precioBase" DECIMAL(10,2) NOT NULL,
    "reglasAplicadas" JSONB NOT NULL,
    "precioFinalHora" DECIMAL(10,2) NOT NULL,
    "totalCobrado" DECIMAL(10,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PriceHistory_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ParkingSpace_parkingLotId_codigo_key" ON "ParkingSpace"("parkingLotId", "codigo");

-- CreateIndex
CREATE INDEX "PricingRule_parkingLotId_estaActiva_idx" ON "PricingRule"("parkingLotId", "estaActiva");

-- CreateIndex
CREATE INDEX "PriceHistory_reservationId_idx" ON "PriceHistory"("reservationId");

-- AddForeignKey
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_parkingSpaceId_fkey" FOREIGN KEY ("parkingSpaceId") REFERENCES "ParkingSpace"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ParkingSpace" ADD CONSTRAINT "ParkingSpace_parkingLotId_fkey" FOREIGN KEY ("parkingLotId") REFERENCES "ParkingLot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PricingRule" ADD CONSTRAINT "PricingRule_parkingLotId_fkey" FOREIGN KEY ("parkingLotId") REFERENCES "ParkingLot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PriceHistory" ADD CONSTRAINT "PriceHistory_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "Reservation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PriceHistory" ADD CONSTRAINT "PriceHistory_parkingSpaceId_fkey" FOREIGN KEY ("parkingSpaceId") REFERENCES "ParkingSpace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

