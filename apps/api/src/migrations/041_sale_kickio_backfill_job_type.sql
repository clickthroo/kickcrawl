-- Adds 'sale_kickio_backfill' to jobs.type's CHECK constraint, same shape
-- as 028/029/030 before it, for the new one-off admin-triggered backfill
-- (lib/backfillSaleKickioData.ts / workers/saleKickioBackfillWorker.ts)
-- that corrects already-synced `sales.profile` snapshots caught by the
-- stripTitleSubtitle/guessTeamFromTitle mid-title player-tag bug and
-- re-pushes the fix to Kickio.
ALTER TABLE jobs DROP CONSTRAINT jobs_type_check;
ALTER TABLE jobs ADD CONSTRAINT jobs_type_check
  CHECK (type IN ('scrape', 'map', 'crawl', 'extract', 'recheck', 'kickio_sync', 'kickio_listing_sync', 'player_name_backfill', 'scrape_results_prune', 'category_backfill', 'sale_kickio_backfill'));
