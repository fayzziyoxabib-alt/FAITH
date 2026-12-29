-- FAITH no longer takes crypto: its TON wallet is not a setting any more. Receipts already sent for
-- crypto keep their "method" and "quote", as part of the payment history.
DELETE FROM "PlatformSetting" WHERE "key" = 'payments.cryptoWallet';
