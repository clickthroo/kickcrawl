import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('backfillCorruptedSaleKickioData', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.doUnmock('../src/db.js');
    vi.doUnmock('../src/lib/kickioTeams.js');
    vi.doUnmock('../src/lib/kickioSync.js');
  });

  it('does nothing and makes no further queries when no rows match the bug signature', async () => {
    const query = vi.fn(async () => ({ rows: [] }));
    vi.doMock('../src/db.js', () => ({ pool: { query } }));

    const { backfillCorruptedSaleKickioData } = await import('../src/lib/backfillSaleKickioData.js');
    const result = await backfillCorruptedSaleKickioData();

    expect(result).toEqual({ checked: 0, fixed: 0, stillNoPlayer: 0, synced: 0, syncFailed: 0, details: [] });
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).toMatch(/kickio_synced_at IS NOT NULL/);
    expect(query.mock.calls[0][0]).toMatch(/'identity' ->> 'player'\) IS NULL/);
  });

  it('rebuilds player/number/team, persists the patched profile, and re-syncs to Kickio', async () => {
    const oldProfileCleverley = {
      source: { url: 'https://casualfootballshirts.co.uk/products/manchester-united-cleverley', marketplace: null, scraped_at: '2026-01-01T00:00:00Z' },
      category: 'Football Shirts',
      identity: {
        team: 'Manchester United - Cleverley 23 -',
        team_kickio_match: 'Manchester United',
        season: '2012-13',
        extra_seasons: [],
        shirt_type: 'Third',
        gender: 'Mens',
        issue: 'Standard Retail Version',
        special_edition: 'Not A Special Edition',
        sleeves: 'Short-Sleeved',
        signed: 'Not Signed',
        player: null,
        number: null,
      },
      listing: {
        condition: 'Very Good',
        description: null,
        manufacturer: null,
        colour: null,
        colour_secondary: null,
        size: 'Medium',
        price: null,
        currency: null,
        quantity: null,
        images: [],
        stock_status: 'Out of Stock',
        boxed_edition: null,
      },
      custom_attributes: {},
      confidence: { team: 'inferred' },
      needs_review: true,
      review_reason: null,
    };

    const oldProfileNoRealPlayer = {
      ...oldProfileCleverley,
      source: { ...oldProfileCleverley.source, url: 'https://casualfootballshirts.co.uk/products/inter-milan-away' },
      identity: { ...oldProfileCleverley.identity, team: 'Inter Milan', team_kickio_match: 'Inter Milan' },
    };

    const targetsQuery = {
      rows: [
        {
          id: 'sale-1',
          url_id: 'url-1',
          price: 45,
          currency: 'GBP',
          detected_at: '2026-11-01T00:00:00Z',
          title: 'Manchester United 2012 Third Shirt - Cleverley 23 - Medium - Very Good\n – Casual Football Shirts',
          profile: oldProfileCleverley,
        },
        {
          id: 'sale-2',
          url_id: 'url-2',
          price: 30,
          currency: 'GBP',
          detected_at: '2026-11-02T00:00:00Z',
          title: 'Inter Milan Away Shirt 12/13 - Good Condition\n – Casual Football Shirts',
          profile: oldProfileNoRealPlayer,
        },
      ],
    };

    const query = vi.fn(async (sql: string) => {
      if (String(sql).includes('FROM sales')) return targetsQuery;
      return { rows: [] };
    });
    vi.doMock('../src/db.js', () => ({ pool: { query } }));
    vi.doMock('../src/lib/kickioTeams.js', async (importOriginal) => {
      const actual = await importOriginal<typeof import('../src/lib/kickioTeams.js')>();
      return {
        ...actual,
        getKickioTeamsForMatching: vi.fn(async () => [
          { name: 'Manchester United', slug: 'manchester-united', country: 'England' },
          { name: 'Inter Milan', slug: 'inter-milan', country: 'Italy' },
        ]),
      };
    });
    const syncAndPersistOutcome = vi.fn(async () => ({ success: true, productId: 'p1', saleId: 's1' }));
    vi.doMock('../src/lib/kickioSync.js', async (importOriginal) => {
      const actual = await importOriginal<typeof import('../src/lib/kickioSync.js')>();
      return { ...actual, syncAndPersistOutcome };
    });

    const { backfillCorruptedSaleKickioData } = await import('../src/lib/backfillSaleKickioData.js');
    const result = await backfillCorruptedSaleKickioData();

    // sale-1: a real player+number the bug was hiding - fixed and resynced.
    expect(result.checked).toBe(2);
    expect(result.fixed).toBe(1);
    expect(result.synced).toBe(1);
    expect(result.stillNoPlayer).toBe(1);
    expect(result.syncFailed).toBe(0);

    expect(syncAndPersistOutcome).toHaveBeenCalledTimes(1);
    const [syncedSale] = syncAndPersistOutcome.mock.calls[0];
    expect(syncedSale.id).toBe('sale-1');
    expect(syncedSale.profile.identity.player).toBe('Cleverley');
    expect(syncedSale.profile.identity.number).toBe('23');
    // The corrupted team guess is cleaned up too, not just player/number.
    expect(syncedSale.profile.identity.team).toBe('Manchester United');
    expect(syncedSale.profile.identity.team_kickio_match).toBe('Manchester United');
    // Every other field this bug never touched is left exactly as it was.
    expect(syncedSale.profile.identity.season).toBe('2012-13');
    expect(syncedSale.profile.listing.condition).toBe('Very Good');
    expect(syncedSale.profile.listing.size).toBe('Medium');

    const updateCall = query.mock.calls.find((c) => String(c[0]).includes('UPDATE sales SET profile'));
    expect(updateCall?.[1][0]).toBe('sale-1');

    // sale-2 genuinely has no player - never written, never re-synced.
    expect(result.details).toHaveLength(1);
    expect(result.details[0].saleId).toBe('sale-1');
  });

  it('counts a sync failure without throwing, and still reports it in details', async () => {
    const oldProfile = {
      source: { url: 'https://thesoccerarchive.com/products/tottenham-kane', marketplace: null, scraped_at: '2026-01-01T00:00:00Z' },
      category: 'Football Shirts',
      identity: {
        team: 'Tottenham -',
        team_kickio_match: 'Tottenham Hotspur',
        season: '2013-14',
        extra_seasons: [],
        shirt_type: 'Home',
        gender: 'Mens',
        issue: 'Standard Retail Version',
        special_edition: 'Not A Special Edition',
        sleeves: 'Short-Sleeved',
        signed: 'Not Signed',
        player: null,
        number: null,
      },
      listing: {
        condition: null,
        description: null,
        manufacturer: null,
        colour: null,
        colour_secondary: null,
        size: 'S',
        price: null,
        currency: null,
        quantity: null,
        images: [],
        stock_status: 'Out of Stock',
        boxed_edition: null,
      },
      custom_attributes: {},
      confidence: { team: 'inferred' },
      needs_review: true,
      review_reason: null,
    };

    const query = vi.fn(async (sql: string) => {
      if (String(sql).includes('FROM sales')) {
        return {
          rows: [
            {
              id: 'sale-3',
              url_id: 'url-3',
              price: 50,
              currency: 'GBP',
              detected_at: '2026-11-03T00:00:00Z',
              title: 'TOTTENHAM 2013-14 HOME SHIRT - KANE 37 - S | THE SOCCER ARCHIVE',
              profile: oldProfile,
            },
          ],
        };
      }
      return { rows: [] };
    });
    vi.doMock('../src/db.js', () => ({ pool: { query } }));
    vi.doMock('../src/lib/kickioTeams.js', async (importOriginal) => {
      const actual = await importOriginal<typeof import('../src/lib/kickioTeams.js')>();
      return { ...actual, getKickioTeamsForMatching: vi.fn(async () => null) };
    });
    const syncAndPersistOutcome = vi.fn(async () => ({ success: false, error: 'Kickio momentarily down' }));
    vi.doMock('../src/lib/kickioSync.js', async (importOriginal) => {
      const actual = await importOriginal<typeof import('../src/lib/kickioSync.js')>();
      return { ...actual, syncAndPersistOutcome };
    });

    const { backfillCorruptedSaleKickioData } = await import('../src/lib/backfillSaleKickioData.js');
    const result = await backfillCorruptedSaleKickioData();

    expect(result.fixed).toBe(1);
    expect(result.synced).toBe(0);
    expect(result.syncFailed).toBe(1);
    expect(result.details[0].resynced).toBe(false);
    expect(result.details[0].syncError).toBe('Kickio momentarily down');
    expect(result.details[0].newPlayer).toBe('Kane');
    expect(result.details[0].newNumber).toBe('37');
  });

  it('reports progress via onProgress for every checked row, including ones left alone', async () => {
    const query = vi.fn(async (sql: string) => {
      if (String(sql).includes('FROM sales')) {
        return {
          rows: [
            {
              id: 'sale-4',
              url_id: 'url-4',
              price: 20,
              currency: 'GBP',
              detected_at: '2026-11-04T00:00:00Z',
              title: 'Inter Milan Away Shirt 12/13 - Good Condition',
              profile: {
                source: { url: 'https://casualfootballshirts.co.uk/products/inter', marketplace: null, scraped_at: '2026-01-01T00:00:00Z' },
                category: 'Football Shirts',
                identity: {
                  team: 'Inter Milan',
                  team_kickio_match: 'Inter Milan',
                  season: '2012-13',
                  extra_seasons: [],
                  shirt_type: 'Away',
                  gender: 'Mens',
                  issue: null,
                  special_edition: null,
                  sleeves: null,
                  signed: null,
                  player: null,
                  number: null,
                },
                listing: {
                  condition: 'Good',
                  description: null,
                  manufacturer: null,
                  colour: null,
                  colour_secondary: null,
                  size: null,
                  price: null,
                  currency: null,
                  quantity: null,
                  images: [],
                  stock_status: 'Out of Stock',
                  boxed_edition: null,
                },
                custom_attributes: {},
                confidence: { team: 'inferred' },
                needs_review: true,
                review_reason: null,
              },
            },
          ],
        };
      }
      return { rows: [] };
    });
    vi.doMock('../src/db.js', () => ({ pool: { query } }));
    vi.doMock('../src/lib/kickioTeams.js', async (importOriginal) => {
      const actual = await importOriginal<typeof import('../src/lib/kickioTeams.js')>();
      return { ...actual, getKickioTeamsForMatching: vi.fn(async () => null) };
    });

    const { backfillCorruptedSaleKickioData } = await import('../src/lib/backfillSaleKickioData.js');
    const onProgress = vi.fn(async () => undefined);
    const result = await backfillCorruptedSaleKickioData(onProgress);

    expect(result.stillNoPlayer).toBe(1);
    expect(result.fixed).toBe(0);
    expect(onProgress).toHaveBeenCalledWith(1, 1);
  });
});
