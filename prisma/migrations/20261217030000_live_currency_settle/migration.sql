-- #126 live currency conversion at settle time: opt-in user setting and
-- paid-currency metadata on settlements. Additive only; canonical
-- amountInCents/currency are untouched.
ALTER TABLE "User" ADD COLUMN "liveCurrencyConversion" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Settlement" ADD COLUMN "paidCurrency" TEXT;
ALTER TABLE "Settlement" ADD COLUMN "paidAmountInCents" INTEGER;
ALTER TABLE "Settlement" ADD COLUMN "rateScaled" INTEGER;
ALTER TABLE "Settlement" ADD COLUMN "rateSource" TEXT;
ALTER TABLE "Settlement" ADD COLUMN "rateDate" TEXT;
