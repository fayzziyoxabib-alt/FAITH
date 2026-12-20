-- scripts/covers.mjs once drew covers onto the server's own disk, which is wiped on every deploy:
-- the files are gone and every such address answers 404. The site draws a cover itself when a
-- product has none. Covers that sellers uploaded have other addresses and are not touched.
UPDATE "Product" SET "coverKey" = NULL WHERE "coverKey" LIKE 'public/covers/%';
