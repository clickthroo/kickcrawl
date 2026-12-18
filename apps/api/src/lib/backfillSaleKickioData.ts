import { pool } from '../db.js';
import {
  type KickioProfile,
  detectManufacturer,
  extractPlayerNameFromTitle,
  extractPlayerNumber,
  guessTeamFromTitle,
  matchKickioTeam,
  normalizePlayerName,
  retailerHostname,
  sanitizeShirtNumber,
  stripManufacturerFromPlayer,
} from '../services/kickioProfile.js';
import { getKickioTeamsForMatching } from './kickioTeams.js';
import { syncAndPersistOutcome, type SaleForSync } from './kickioSync.js';

/**
 * One-off backfill for already-synced `sales` rows caught by the real bug
 * in stripTitleSubtitle/guessTeamFromTitle (services/kickioProfile.ts,
 * fixed alongside this file): casualfootballshirts.co.uk and
 * thesoccerarchive.com both write a specific unit's size as its OWN
 * trailing "- <Size>" segment after the player+number tag, which pushed
 * the tag out of the title's literal end - every bare-end-anchored check
 * missed it, AND the corrupted team guess ("Manchester United - Cleverley
 * 23 -", "Tottenham -") still survived Kickio team matching often enough
 * (normalizeKickioTeamName strips all punctuation, so "Tottenham -"
 * normalizes down to "tottenham" and matches fine) that these sales synced
 * to Kickio successfully, just with player/number silently missing.
 *
 * This is NOT the same gap lib/backfillPlayerNames.ts's own doc comment
 * flags ("does not touch the sales table's permanent snapshots or trigger
 * a Kickio re-sync") - that one only ever updates `urls`. Migration 008's
 * own comment explains why `sales.profile` needs its own fix entirely: it
 * is a deliberate point-in-time snapshot, never recomputed once taken, so
 * correcting the scraper code never retroactively fixes a sale already
 * recorded (and, since already synced here, already sitting in Kickio's
 * own database) with the bug's bad output. The admin UI's existing "Force
 * resync" button (routes/admin/sales.ts) can't fill this gap either - it
 * re-fetches the LIVE source page, which a sold listing has often already
 * been removed from by the retailer, exactly the case this backfill most
 * needs to handle. Rebuilding from the sale's own already-stored `title`
 * column instead means it works for every affected sale, delisted or not.
 *
 * Deliberately surgical rather than a full buildKickioProfile() rebuild
 * (unlike backfillItemProfiles.ts/backfillPlayerNames.ts, which rebuild
 * everything from fresh scrape data): only title/url/stored gender are
 * available here, not the original description/extracted/images that fed
 * every OTHER field of the stored profile, so only identity.team/
 * team_kickio_match/player/number - the fields this specific bug actually
 * corrupted - are recomputed and patched in. Every other field (condition,
 * size, colour, season, images, ...) is left exactly as originally
 * captured, so this can't accidentally regress something this bug never
 * touched.
 */
const AFFECTED_BASE_URLS = [
  'https://casualfootballshirts.co.uk',
  'https://www.casualfootballshirts.co.uk',
  'https://thesoccerarchive.com',
  'https://www.thesoccerarchive.com',
];

interface TargetRow {
  id: string;
  url_id: string;
  price: number | null;
  currency: string | null;
  detected_at: string;
  title: string | null;
  profile: KickioProfile;
}

export interface SaleKickioBackfillDetail {
  saleId: string;
  title: string | null;
  newPlayer: string;
  newNumber: string | null;
  resynced: boolean;
  syncError?: string;
}

export interface SaleKickioBackfillResult {
  checked: number;
  fixed: number;
  stillNoPlayer: number;
  synced: number;
  syncFailed: number;
  details: SaleKickioBackfillDetail[];
}

export async function backfillCorruptedSaleKickioData(
  onProgress?: (done: number, total: number) => Promise<void> | void,
): Promise<SaleKickioBackfillResult> {
  const { rows: targets } = await pool.query<TargetRow>(
    `SELECT sa.id, sa.url_id, sa.price, sa.currency, sa.detected_at, sa.title, sa.profile
     FROM sales sa
     JOIN sites st ON st.id = sa.site_id
     WHERE st.base_url = ANY($1::text[])
       AND sa.kickio_synced_at IS NOT NULL
       AND (sa.profile -> 'identity' ->> 'player') IS NULL`,
    [AFFECTED_BASE_URLS],
  );

  const result: SaleKickioBackfillResult = {
    checked: targets.length,
    fixed: 0,
    stillNoPlayer: 0,
    synced: 0,
    syncFailed: 0,
    details: [],
  };
  if (targets.length === 0) return result;

  const kickioTeams = await getKickioTeamsForMatching();

  for (let i = 0; i < targets.length; i++) {
    const row = targets[i];
    const oldProfile = row.profile;
    const title = row.title ?? '';
    const hostname = retailerHostname(oldProfile.source?.url ?? null);

    const newTeam = guessTeamFromTitle(title, hostname) || null;
    let newPlayer = normalizePlayerName(newTeam, extractPlayerNameFromTitle(title, hostname));
    const manufacturerForStrip = oldProfile.listing.manufacturer ?? detectManufacturer(title);
    newPlayer = stripManufacturerFromPlayer(newPlayer, manufacturerForStrip);
    const newNumber = sanitizeShirtNumber(extractPlayerNumber(title, hostname));

    if (!newPlayer) {
      // Genuinely no player on this listing (a blank/squad-number shirt) -
      // correctly still null, not a bug, nothing to fix or resend.
      result.stillNoPlayer += 1;
      if (onProgress) await onProgress(i + 1, targets.length);
      continue;
    }

    const newTeamMatch =
      newTeam && kickioTeams ? (matchKickioTeam(newTeam, kickioTeams, oldProfile.identity.gender)?.name ?? null) : oldProfile.identity.team_kickio_match;

    const patchedProfile: KickioProfile = {
      ...oldProfile,
      identity: {
        ...oldProfile.identity,
        team: newTeam ?? oldProfile.identity.team,
        team_kickio_match: newTeamMatch,
        player: newPlayer,
        number: newNumber,
      },
    };

    await pool.query(`UPDATE sales SET profile = $2 WHERE id = $1`, [row.id, JSON.stringify(patchedProfile)]);
    result.fixed += 1;

    const detail: SaleKickioBackfillDetail = {
      saleId: row.id,
      title: row.title,
      newPlayer,
      newNumber,
      resynced: false,
    };

    const saleForSync: SaleForSync = {
      id: row.id,
      url_id: row.url_id,
      price: row.price,
      currency: row.currency,
      detected_at: row.detected_at,
      profile: patchedProfile,
    };
    const outcome = await syncAndPersistOutcome(saleForSync);
    if (outcome.success) {
      result.synced += 1;
      detail.resynced = true;
    } else {
      result.syncFailed += 1;
      detail.syncError = outcome.error;
    }
    result.details.push(detail);

    console.log(
      `[backfillSaleKickioData] sale ${row.id} "${row.title}" -> player=${newPlayer} number=${newNumber ?? 'null'} resynced=${detail.resynced}${detail.syncError ? ` error=${detail.syncError}` : ''}`,
    );

    if (onProgress) await onProgress(i + 1, targets.length);
  }

  return result;
}
