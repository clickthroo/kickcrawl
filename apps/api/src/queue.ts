import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { config } from './config.js';

export const redisConnection = new Redis(config.redisUrl, {
  maxRetriesPerRequest: null,
});

export interface CrawlJobData {
  jobId: string;
  siteId: string;
  url: string;
  limit: number;
  maxDepth: number;
  includePaths: string[];
  excludePaths: string[];
  scrapeOptions: {
    formats?: ('markdown' | 'html' | 'links' | 'screenshot')[];
    onlyMainContent?: boolean;
    useBrowser?: boolean;
  };
}

export const crawlQueue = new Queue<CrawlJobData>('crawl', { connection: redisConnection });

// A single global sweep (not per-site) - recheckWorker.ts loops every
// active site's already-fetched items itself, same as "Crawl all sites"
// loops sites, so there's nothing site-specific to put in the job data.
export const recheckQueue = new Queue('recheck', { connection: redisConnection });

// Same shape as recheckQueue - a single global sweep of every not-yet-
// synced row in the local sales table (workers/kickioSyncWorker.ts),
// nothing per-job to pass in.
export const kickioSyncQueue = new Queue('kickio_sync', { connection: redisConnection });

// A single global sweep of every opted-in site's active inventory
// (workers/kickioListingSyncWorker.ts) - list/refresh anything In Stock,
// delist anything that's since sold. Same "nothing per-job to pass in"
// shape as kickioSyncQueue above.
export const kickioListingSyncQueue = new Queue('kickio_listing_sync', { connection: redisConnection });

// A single global sweep (workers/crawlAllWorker.ts) that periodically
// re-queues a crawl for every active site, the same "Crawl all sites"
// button already does manually (lib/crawlAll.ts) - discovering NEW items
// only ever happens via a crawl, never via recheckQueue's own hourly
// sweep (which only revisits URLs already in the database), so without
// this, new listings only ever appear when an admin clicks the button
// themselves. Same "nothing per-job to pass in" shape as the other
// global sweeps above.
export const crawlAllScheduleQueue = new Queue('crawl_all_schedule', { connection: redisConnection });

// A single one-off, admin-triggered job (workers/playerNameBackfillWorker.ts) -
// never scheduled/repeatable, unlike the queues above. Run as a real BullMQ
// job (not inline in the HTTP request) so a large matching set can't make
// the triggering request hang past the admin UI's own fetch timeout.
export const playerNameBackfillQueue = new Queue('player_name_backfill', { connection: redisConnection });

// A daily sweep (workers/scrapeResultsPruneWorker.ts) that deletes
// scrape_results rows nothing in the app reads any more - every query
// against this table only ever wants the latest row per (url_id, format),
// or a specific job's own rows while that job is still recent/visible on
// the Jobs page. Built after scrape_results' unbounded, insert-only
// growth (one new row every hourly recheck, for every eligible item,
// forever) filled the production Postgres volume entirely. Also exposes
// a one-off admin-triggered run (routes/admin/jobs.ts), same "button
// enqueues, a Worker does the work, progress on the Jobs page" shape as
// the Kickio sync recovery sweep and the player-name backfill.
export const scrapeResultsPruneQueue = new Queue('scrape_results_prune', { connection: redisConnection });

// A single one-off, admin-triggered job (workers/categoryBackfillWorker.ts) -
// never scheduled/repeatable, same shape as playerNameBackfillQueue above.
// Backfills migration 030's new `category` column for every already-
// fetched row that predates it.
export const categoryBackfillQueue = new Queue('category_backfill', { connection: redisConnection });

// A single one-off, admin-triggered job (workers/saleKickioBackfillWorker.ts) -
// never scheduled/repeatable, same shape as playerNameBackfillQueue above.
// Corrects already-synced `sales.profile` snapshots caught by the
// stripTitleSubtitle/guessTeamFromTitle mid-title player-tag bug (see
// lib/backfillSaleKickioData.ts's own doc comment) and re-pushes the fix to
// Kickio - unlike playerNameBackfillQueue, this one also makes outbound
// Kickio API calls per affected row, not just a DB write.
export const saleKickioBackfillQueue = new Queue('sale_kickio_backfill', { connection: redisConnection });
