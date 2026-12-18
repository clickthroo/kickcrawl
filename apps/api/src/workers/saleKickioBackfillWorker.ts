import { Worker } from 'bullmq';
import { redisConnection, saleKickioBackfillQueue } from '../queue.js';
import { pool } from '../db.js';
import { createJob, failJob } from '../lib/jobRecords.js';
import { backfillCorruptedSaleKickioData } from '../lib/backfillSaleKickioData.js';

/**
 * Runs the one-off sales/Kickio backfill (lib/backfillSaleKickioData.ts) as
 * a real BullMQ job rather than inline in the triggering HTTP request -
 * same reasoning as workers/playerNameBackfillWorker.ts: a real backlog,
 * each row needing a DB write AND an outbound Kickio API call, can easily
 * outlast the admin UI's own request timeout.
 */
export async function processSaleKickioBackfill(): Promise<void> {
  const jobId = await createJob('sale_kickio_backfill', null, {}, 'running');

  try {
    const result = await backfillCorruptedSaleKickioData(async (done, total) => {
      await pool.query(`UPDATE jobs SET total_pages = $2, completed_pages = $3 WHERE id = $1`, [
        jobId,
        total,
        done,
      ]);
    });

    await pool.query(`UPDATE jobs SET status = 'completed', finished_at = now() WHERE id = $1`, [jobId]);
    console.log(
      `[saleKickioBackfillWorker] job ${jobId}: checked=${result.checked} fixed=${result.fixed} ` +
        `stillNoPlayer=${result.stillNoPlayer} synced=${result.synced} syncFailed=${result.syncFailed}`,
    );
  } catch (err) {
    await failJob(jobId, err instanceof Error ? err.message : String(err));
    throw err;
  }
}

export function startSaleKickioBackfillWorker(): Worker {
  const worker = new Worker(
    'sale_kickio_backfill',
    async () => {
      await processSaleKickioBackfill();
    },
    {
      connection: redisConnection,
      concurrency: 1,
      // Same rationale as playerNameBackfillWorker.ts - a single-instance
      // app has no live process to resume a stalled job, so don't let
      // BullMQ retry one on its own.
      maxStalledCount: 0,
      // Generous relative to a full sweep (each matching row is a DB write
      // plus a real outbound Kickio API round trip) - BullMQ's 30s default
      // stall watchdog would otherwise kill a run processing more than a
      // handful of rows.
      lockDuration: 30 * 60_000,
    },
  );
  worker.on('failed', (job, err) => {
    console.error(`[saleKickioBackfillWorker] job ${job?.id} failed:`, err);
  });
  return worker;
}

/**
 * Enqueues the one-off sweep - the real target of
 * POST /api/admin/sales/backfill-kickio-data (routes/admin/sales.ts). Never
 * scheduled/repeatable: this bug's existing backlog is fixed and one-time,
 * not something that recurs on its own.
 */
export async function enqueueSaleKickioBackfill(): Promise<void> {
  await saleKickioBackfillQueue.add('sale_kickio_backfill', {});
}
