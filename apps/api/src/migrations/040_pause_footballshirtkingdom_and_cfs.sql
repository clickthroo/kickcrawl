-- Pauses Football Shirt Kingdom and Casual Football Shirts at the user's
-- explicit request - both already have a confirmed data-quality concern on
-- record (cfs was returning player=null/number=null on 100% of real
-- listings with a name until the stripTitleSubtitle/segment-ordering fix in
-- this same series of migrations; Football Shirt Kingdom still has a known
-- unhandled name+number-mid-title-with-no-marker shape). is_active = false
-- is this app's own pause mechanism - excluded from crawlAll.ts,
-- siteResolver.ts and recheckWorker.ts's "SELECT * FROM sites WHERE
-- is_active = true" queries, so no new crawl or recheck work is scheduled
-- for either site until it's set back to true, without losing any of their
-- existing configuration or already-scraped items.
--
-- Uses the guarded-UPDATE convention (see lib/migrate.ts) since both are
-- single-row updates by a literal base_url - 036/037's silent no-op (missing
-- "www.") is exactly the failure mode this guards against.
DO $$
BEGIN
  UPDATE sites SET is_active = false
  WHERE base_url IN ('https://footballshirtkingdom.com', 'https://www.footballshirtkingdom.com');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'migration 040: base_url not found for Football Shirt Kingdom (neither https://footballshirtkingdom.com nor https://www.footballshirtkingdom.com)';
  END IF;
END $$;

DO $$
BEGIN
  UPDATE sites SET is_active = false
  WHERE base_url IN ('https://casualfootballshirts.co.uk', 'https://www.casualfootballshirts.co.uk');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'migration 040: base_url not found for Casual Football Shirts (neither https://casualfootballshirts.co.uk nor https://www.casualfootballshirts.co.uk)';
  END IF;
END $$;
