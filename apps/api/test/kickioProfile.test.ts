import { describe, expect, it } from 'vitest';
import {
  buildKickioProfile,
  detectColours,
  detectShirtType,
  detectStockStatus,
  extractLabeledCondition,
  extractPlayerNameFromTitle,
  extractPlayerNumber,
  extractSeason,
  extractSeasonSpan,
  extractSizeFromTitle,
  extractSizeFromVariant,
  normalizeSizeOption,
  gradeConditionText,
  guessTeamFromTitle,
  matchKickioTeam,
  debugMatchKickioTeam,
  normalizePlayerName,
  repairSeasonSpacing,
  retailerHostname,
  RETAILER_CONDITION_OVERRIDES,
  stripTitleSubtitle,
} from '../src/services/kickioProfile.js';

describe('detectShirtType', () => {
  it('checks Goalkeeper before Home/Away', () => {
    expect(detectShirtType('Home Goalkeeper Shirt').type).toBe('GK Home');
    expect(detectShirtType('Home Goalkeeper Shirt').certain).toBe(true);
  });

  it('flags a bare Goalkeeper mention with no qualifier as uncertain', () => {
    const r = detectShirtType('Goalkeeper Shirt Size L');
    expect(r.type).toBe('GK Home');
    expect(r.certain).toBe(false);
  });

  it('names the actual defaulted type ("GK Home") in buildKickioProfile\'s review reason, not a hardcoded "Home"', () => {
    // Real title: "2022-23 Manchester United adidas Goalkeeper Shirt M
    // H64059" has no Home/Away/Third/Fourth qualifier, so detectShirtType
    // correctly defaults it to "GK Home" (asserted above) - but the
    // review-reason message buildKickioProfile pushed for any uncertain
    // type was a hardcoded "...type defaulted to Home" regardless of what
    // r.type actually was, misleading a reviewer on every such goalkeeper
    // listing.
    const profile = buildKickioProfile({
      url: 'https://www.vintagefootballshirts.com/products/x',
      title: '2022-23 Manchester United adidas Goalkeeper Shirt M H64059',
    });
    expect(profile.identity.shirt_type).toBe('GK Home');
    expect(profile.review_reason).toContain(
      'no explicit Home/Away/Third/Fourth/GK keyword found - type defaulted to GK Home',
    );
  });

  it('resolves player to null (not the team name) on a marked-number goalkeeper shirt with no real back-print', () => {
    // Real title: "1988-90 England Goalkeeper Shirt #1 M" - with the full
    // team context buildKickioProfile has (unlike bare
    // extractPlayerNameFromTitle, tested above), normalizePlayerName
    // recognises "England" as a leftover team-name fragment, not a real
    // player, and correctly reduces it to null rather than surfacing the
    // team's own name as if it were a back-printed surname.
    const profile = buildKickioProfile({
      url: 'https://www.vintagefootballshirts.com/products/x',
      title: '1988-90 England Goalkeeper Shirt #1 M',
    });
    expect(profile.identity.player).toBeNull();
    expect(profile.identity.number).toBe('1');
  });

  it('maps Training/Pre-Match to their own real Type values, not null', () => {
    // Kickio's live "type" product_feature was re-checked directly
    // against its admin UI's own Variants list and now has 10 values, not
    // the 8 the original 20260522030000_align_features_to_kickio.sql
    // seed migration had: "Pre-Match" and "Training" have since been
    // added as real, flat Type values (no "GK Training" - Goalkeeper
    // still takes priority, tested separately below), so they're no
    // longer left null/flagged for review the way they used to be.
    expect(detectShirtType('Training Top').type).toBe('Training');
    expect(detectShirtType('Training Top').certain).toBe(true);
    expect(detectShirtType('Pre-Match Shirt').type).toBe('Pre-Match');
    expect(detectShirtType('Pre-Match Shirt').certain).toBe(true);
  });

  it('still prefers a GK-qualified type over Training/Pre-Match when both are present', () => {
    // Kickio has no "GK Training"/"GK Pre-Match" variant, so Goalkeeper
    // keeps priority over Training/Pre-Match here, same as it already has
    // over Home/Away/Third/Fourth - pending real evidence that a listing
    // actually needs a flat "Training" instead when both words appear.
    expect(detectShirtType('Goalkeeper Training Top').type).toBe('GK Home');
  });

  it('detects Away', () => {
    expect(detectShirtType('Man Utd 96/97 Away Shirt').type).toBe('Away');
  });

  it('defaults to Home when no token is present, but marks it uncertain', () => {
    const r = detectShirtType('Arsenal Shirt Size L');
    expect(r.type).toBe('Home');
    expect(r.certain).toBe(false);
  });
});

describe('extractSeason', () => {
  it('expands two-digit shorthand', () => {
    expect(extractSeason('Man Utd 96/97 Away Shirt').season).toBe('1996-97');
  });

  it('leaves a bare tournament year blank', () => {
    expect(extractSeason('1998 France World Cup Shirt').season).toBe('');
  });

  it('expands two bare eBay-style years into a range', () => {
    expect(extractSeason('Liverpool Home Shirt 1990 1992').season).toBe('1990-91');
  });

  it('collapses three consecutive seasons into one span with extras', () => {
    const r = extractSeasonSpan('Arsenal 1991-92 1992-93 1993-94 Home');
    expect(r.season).toBe('1991-92');
    expect(r.extraSeasons).toEqual(['1992-93', '1993-94']);
  });

  it('keeps the extra season from a single two-year-span range like "1998-00"', () => {
    // Regression: a lone "YYYY-YY" range spanning more than one season was
    // being re-normalized from its own collapsed season string, silently
    // dropping the extra season it had already correctly computed.
    const r = extractSeason('1998-00 Nigeria Home Shirt L');
    expect(r.season).toBe('1998-99');
    expect(r.extraSeasons).toEqual(['1999-00']);
  });

  it('does the same via extractSeasonSpan (the function actually used for titles)', () => {
    const r = extractSeasonSpan('1998-00 Nigeria Home Shirt L');
    expect(r.season).toBe('1998-99');
    expect(r.extraSeasons).toEqual(['1999-00']);
  });

  it('leaves multiple distinct season ranges blank', () => {
    expect(extractSeason('Chelsea 2010-11 and 2015-16 Home Shirt').season).toBe('');
  });
});

describe('repairSeasonSpacing', () => {
  it('rewrites a year + bare short-year pair back into slash form when it resolves to a real multi-season span', () => {
    // Real confirmed case: footballfinery.co.uk's own <title> tag strips
    // the "/" out of "1990/92" (a genuine 2-season kit), leaving "1990
    // 92" with no separator at all for extractSeasonSpan's own regexes to
    // match on.
    expect(repairSeasonSpacing('1990 92 Glasgow Rangers Home Football Shirt XL Admiral')).toBe(
      '1990/92 Glasgow Rangers Home Football Shirt XL Admiral',
    );
  });

  it('leaves an unrelated year + short-number pair untouched when it does not form a plausible multi-season span', () => {
    // "1997 98" is just a single season (1997-98) - normalizeSeason
    // produces zero extra seasons for it, so there's nothing to repair;
    // leaving it as-is is still correct since extractSeasonSpan's own
    // existing "two bare years"/single-year rules already read this
    // right without any slash at all.
    expect(repairSeasonSpacing('1997 98 PSG Away Football Shirt')).toBe('1997 98 PSG Away Football Shirt');
  });

  it('never rewrites into an implausible multi-decade span, even though the chronology math alone would allow it', () => {
    // Confirmed a real risk, not theoretical: normalizeSeason('2021-05')
    // resolves to an 84-season span running all the way to 2105, since
    // its own century-rollover math has no way to tell a genuinely later
    // year apart from an unrelated 2-digit number that just happens to be
    // smaller. Capped at the same 12-year bound extractSeasonSpan itself
    // already uses elsewhere.
    expect(repairSeasonSpacing('Shirt 2021 05 Edition')).toBe('Shirt 2021 05 Edition');
  });
});

describe('footballfinery.co.uk season-spacing fix', () => {
  it('recovers the second season of a real multi-season listing whose title lost its separator', () => {
    const profile = buildKickioProfile({
      url: 'https://www.footballfinery.co.uk/products/1990-92-glasgow-rangers-home-football-shirt-xl-admiral',
      title: '1990 92 Glasgow Rangers Home Football Shirt XL Admiral – Football Finery',
      description: 'Condition:  Excellent.',
    });
    expect(profile.identity.season).toBe('1990-91');
    expect(profile.identity.extra_seasons).toEqual(['1991-92']);
  });

  it('does not apply this repair on a different site, where the same bare-space shape has no confirmed cause', () => {
    const profile = buildKickioProfile({
      url: 'https://www.casualfootballshirts.co.uk/products/example',
      title: '1990 92 Some Unrelated Listing',
      description: 'No condition info.',
    });
    // Unrepaired, this reads as the single season 1990-91 (no "/" for
    // extractSeasonSpan's regexes to match a span on) - correct, since
    // this site has no confirmed title-spacing quirk to justify repairing it.
    expect(profile.identity.season).toBe('1990-91');
    expect(profile.identity.extra_seasons).toEqual([]);
  });
});

describe('guessTeamFromTitle', () => {
  it('recovers the team from a title, stripping type/season/manufacturer noise', () => {
    expect(guessTeamFromTitle('Manchester United 2012-13 Away Shirt Rooney #10')).toBe(
      'Manchester United',
    );
  });

  it('strips two-digit season shorthand too', () => {
    expect(guessTeamFromTitle('Man Utd 96/97 Away Shirt')).toBe('Man Utd');
  });

  it('strips a pipe-delimited site-name suffix rather than leaking it into the team', () => {
    expect(guessTeamFromTitle('1989-90 Wrexham Away Shirt M | Vintage Football Shirts')).toBe('Wrexham');
  });

  it('strips a dash-delimited site-name suffix even when a pipe suffix is absent', () => {
    expect(guessTeamFromTitle('1989-90 Wrexham Away Shirt M - Vintage Football Shirts')).toBe('Wrexham');
  });

  // Confirmed in production on casualfootballshirts.co.uk, whose own
  // titles use " - " as an internal field separator BEFORE their real
  // trailing site-name suffix ("Manchester United 1994/1995/1996 Third
  // Shirt - Extra Large - Cantona 7 - Casual Football Shirts"): cutting at
  // the FIRST delimiter (this test's own old expectation) threw away
  // "Extra Large - Cantona 7" along with the real site suffix, silently
  // losing every player name and shirt number this retailer's titles ever
  // had. A trailing "<title> - <site name>" suffix is always the LAST
  // segment of a scraped <title>, so cutting at the last delimiter (of
  // either kind, whichever actually ends up later) is what correctly
  // preserves a title's own earlier, unrelated punctuation.
  it('cuts at whichever of a dash or pipe subtitle delimiter comes LAST, not first - preserves the title\'s own earlier punctuation', () => {
    expect(guessTeamFromTitle('Wrexham Away Shirt | Site - Extra Junk')).toBe('Wrexham | Site');
  });

  it('strips tournament words and a trailing leftover size letter', () => {
    expect(guessTeamFromTitle('1998 France World Cup Shirt Size M')).toBe('France');
  });

  it('strips an "L/S" sleeve-length marker even when a "#<number>" player tag follows it directly', () => {
    // Real listing, surviving as "Barcelona L/": \b is a word-CHARACTER
    // boundary, not a real token boundary, so it's satisfied right after
    // the "/" in "L/S" too - the "#<number> <word>" strip was reading the
    // lone "S" after that slash as a one-letter "player name" (the same
    // allowance added for a bare initial like "P."), stripping "S #12"
    // and leaving the "L/" stub behind with no "S" left for a later,
    // dedicated L/S strip to ever recognise as a whole token again.
    expect(guessTeamFromTitle('1997-98 Barcelona Kappa Match Issue Home Shirt L/S #12 S')).toBe(
      'Barcelona',
    );
  });

  it('strips a bare "Zip" (full-zip top) the same way the half/quarter-zip shapes are already stripped', () => {
    // Real listing, surviving as "West Ham Zip" once "Training"/"Jacket"
    // were already stripped, leaving only "Zip" behind with nothing for
    // the more specific "<digit>/<digit> Zip"/"Quarter-Zip" patterns to
    // match against.
    expect(guessTeamFromTitle('2025-26 West Ham Umbro Training Zip Jacket *w/tags* S TM12552NS-030')).toBe(
      'West Ham',
    );
  });

  it('returns empty rather than a bare size code when nothing real is left', () => {
    expect(guessTeamFromTitle('2020-21 Home Shirt Size L')).toBe('');
  });

  it('strips a spelled-out size word, and the stray punctuation left behind by removing it', () => {
    // The real title from a live Vinted listing (via Re-scrape): the
    // season and the size are separated by a period, not a space, so once
    // "20/21" is stripped the leftover "." was sitting right in front of
    // "Small" - previously surviving as "Ajax . Small" because only the
    // abbreviated size forms (XS/XL/etc) were stripped, never the spelled-
    // out ones a real seller actually typed.
    expect(guessTeamFromTitle('Adidas Ajax away top 20/21. Small mens')).toBe('Ajax');
  });

  it('strips Medium and Large the same way', () => {
    expect(guessTeamFromTitle('Liverpool Home Shirt Medium')).toBe('Liverpool');
    expect(guessTeamFromTitle('Arsenal Away Shirt Large')).toBe('Arsenal');
  });

  it('strips a quoted special-edition aside rather than leaking it into the team', () => {
    // Confirmed against a real vintagefootballshirts.com listing - the
    // quoted trophy name was surviving verbatim (plus a stray SKU-shaped
    // number split off the site's own product code) leaving
    // "Sevilla 'Antonio Puerta Trophy' 83" where only "Sevilla" is real.
    expect(guessTeamFromTitle("2019 Sevilla Nike 'Antonio Puerta Trophy' Home Shirt")).toBe('Sevilla');
  });

  it('leaves an apostrophe inside a real word alone (not mistaken for a quoted span)', () => {
    expect(guessTeamFromTitle("N'Golo's 2018 France Home Shirt")).toBe("N'Golo's France");
  });

  it('strips a trailing stock/reference code, and the size letter it displaced from the end', () => {
    // The real title from a live vintagefootballshirts.com listing - "S"
    // used to survive as part of the guess because the site's own 6-digit
    // stock code came after it, pushing "S" away from the very end where
    // the bare-size-letter cleanup only ever looked.
    expect(guessTeamFromTitle('2003-05 Barcelona Nike Training Shirt S 112587')).toBe('Barcelona');
  });

  it('leaves a real, short club number alone - only a long stock-code-shaped number is stripped', () => {
    expect(guessTeamFromTitle('Hannover 96 Home Shirt 2019-20')).toBe('Hannover 96');
  });

  it('strips a short trailing stock code that a digit-length threshold alone could never safely catch', () => {
    // Real title from a live listing: "Team: Celtic 47" was leaking
    // through - the digit-length-based strip above requires 5+ digits
    // specifically so it can never mistake a real club number
    // (Hannover 96) for a stock code, but that same restraint meant a
    // short code like this bare "47" survived untouched. Anchoring to
    // the size word immediately before it (present in the real title)
    // is what makes this one safe to strip despite being just 2 digits.
    expect(guessTeamFromTitle('2012-13 Celtic Nike Home Shirt XL 47')).toBe('Celtic');
  });

  it('strips an alphanumeric trailing stock code the same way', () => {
    // Real title from a live listing: "Team: Celtic M HA8318" - "M" isn't
    // in the abbreviated XL/XXL/... list stripped early, so it survived
    // all the way to the end, and the purely-numeric stock-code strip
    // above can't match a letter-prefixed code like this at all.
    expect(guessTeamFromTitle('2022-23 Celtic adidas Third Shirt M HA8318')).toBe('Celtic');
  });

  it('strips a colour word sitting between the team name and the kit type', () => {
    // The real title from a live Vinted listing: "Pink" is a colour
    // qualifier, not part of the team name, but nothing was stripping it -
    // it survived as "Arsenal Pink" the same way an unstripped size word
    // used to leak through before that was fixed above.
    expect(guessTeamFromTitle('Arsenal Pink Third Shirt 22/23 Small')).toBe('Arsenal');
  });

  it('strips this retailer\'s "*w/tags*" condition note rather than leaking it into the team', () => {
    // Real title from a live vintagefootballshirts.com listing: "Team:
    // Leeds w/tags" was leaking through - the asterisks around it were
    // already stripped, but nothing recognised the bare "w/tags" token
    // itself as a condition note (this retailer's own shorthand for
    // BNWT/BNWOT) rather than part of the team name.
    expect(guessTeamFromTitle('2013-14 Leeds Macron Home Shirt *w/tags*')).toBe('Leeds');
  });

  it('strips a trailing alphanumeric stock code even with no size word in front of it to anchor on', () => {
    // Real title from a live listing: "Team: Ukraine w/tags JZ4622" -
    // unlike the earlier "Celtic M HA8318" case, there's no size word
    // between the condition note and the code for the size+code strip
    // above to anchor on, and the code isn't purely numeric either, so
    // neither existing stock-code strip could catch it.
    expect(guessTeamFromTitle('2026 Ukraine adidas Home Shirt *w/tags* JZ4622')).toBe('Ukraine');
  });

  it('leaves a real club name ending in a number alone - the new alphanumeric-code strip only matches letters fused directly onto digits', () => {
    // Guards the new stock-code strip against being too broad: it only
    // matches a couple of LETTERS immediately fused onto digits with no
    // space ("HA8318", "JZ4622"), so a genuine trailing club number - which
    // is always separated by a space, never fused onto the preceding word -
    // is never mistaken for one.
    expect(guessTeamFromTitle('Hannover 96 Away Shirt 2019-20')).toBe('Hannover 96');
  });

  it('strips a trailing stock code that comes BEFORE the size word instead of after', () => {
    // Real title from a live listing: "Team: Manchester City 77" - every
    // other stock-code strip above assumes the retailer's own code comes
    // AFTER the size ("... Shirt XL 47"), but this listing had it the
    // other way around ("... Shirt *w/tags* 77 XL"). The unconditional,
    // un-anchored abbreviated-size-word strip elsewhere in this function
    // cleanly removed the trailing "XL" on its own, but that left the "77"
    // in front of it orphaned with no size word left to anchor a strip on.
    expect(guessTeamFromTitle('2024-25 Manchester City Puma Authentic GK Home Shirt *w/tags* 77 XL')).toBe(
      'Manchester City',
    );
  });

  it('does not mistake a real word immediately before a trailing size letter for a stock code', () => {
    // Guards the new code-before-size strip against being too broad: it
    // only matches when that word contains a digit, since - unlike the
    // size-then-code direction, which is anchored by the code sitting
    // safely AFTER a known size-word boundary - a plain word here could
    // just as easily be genuinely part of the team name itself.
    expect(guessTeamFromTitle('2012-13 Celtic Home Shirt M')).toBe('Celtic');
  });

  it("strips a manufacturer's own product-line name and an all-caps trailing SKU rather than leaking either into the team", () => {
    // Real title from a live listing: "Team: Liverpool Originals LFSTLR" -
    // "Originals" is adidas's own product-line name (as in "adidas
    // Originals"), not part of the team, and "LFSTLR" is this retailer's
    // own style/SKU code, in a shape (bare letters, no digits) neither of
    // the other trailing-code strips above can match.
    expect(guessTeamFromTitle('2025-26 Liverpool adidas Originals LFSTLR Home Shirt *w/tags*')).toBe('Liverpool');
  });

  it('leaves a short, real team abbreviation in all caps alone - only a 4+ letter trailing code is stripped', () => {
    // Guards the new trailing all-caps code strip against being too
    // broad: a genuine short team abbreviation (PSG, USA) is common
    // enough as the entire team name on its own that it's deliberately
    // left below the length threshold that the style/SKU code strip uses.
    expect(guessTeamFromTitle('PSG Home Shirt')).toBe('PSG');
  });

  it('strips a manufacturer collab line rather than leaking it into the team', () => {
    // Real title from a live listing: "Team: Manchester United x George
    // Best LS" - "x George Best" names a tribute/collaboration line, not
    // the team, and "LS" is this retailer's own shorthand for long-sleeve
    // (the same thing "L/S" already covers, just without the slash).
    expect(guessTeamFromTitle('2024-25 Manchester United adidas Originals x George Best LS Shirt *w/tags*')).toBe(
      'Manchester United',
    );
  });

  it('strips a trailing alphanumeric stock code with a letter suffix, a shape the other code strips miss', () => {
    // Real title from a live listing: "Team: Plymouth PLY25001R" - the
    // existing fused letters-then-digits strip only matches when the code
    // ENDS in digits ("HA8318"), but this one has a trailing letter after
    // the digits too, so it needed a broader mixed-alphanumeric strip.
    expect(guessTeamFromTitle('2025-26 Plymouth Puma Home Shirt *BNIB* PLY25001R')).toBe('Plymouth');
    // Real title from a live listing: "Team: Northampton Town NOR25501R" -
    // same shape, confirming it's this retailer's general SKU format, not
    // a one-off.
    expect(guessTeamFromTitle('2025-26 Northampton Town Puma Home Shirt NOR25501R')).toBe('Northampton Town');
  });

  it('strips a long hash-like alphanumeric code the same way', () => {
    // Real title from a live listing: "Team: Qpr Hm0h6ca2690que" - the
    // whole title was in solid capitals, so once the code was stripped,
    // the leftover "QPR" fell under the length-3 threshold that keeps a
    // real short abbreviation (PSG, USA) untouched rather than wrongly
    // title-casing it - a better outcome than the title-cased "Qpr" the
    // original bug produced, since "QPR" is the correct form to begin
    // with.
    expect(guessTeamFromTitle('2025-26 QPR Errea Away Shirt *w/tags* HM0H6CA2690QUE')).toBe('QPR');
  });

  it('strips a paired size+code even when a noise word originally sat between them', () => {
    // Real titles from live listings surviving as "England 72" and
    // "France S 57": the size+code pairing strips above only ever ran
    // ONCE, early in the pipeline, before words like "Retro" had been
    // stripped - so when one of those words sat directly between the size
    // and the code ("XL Retro 72"), the pair wasn't adjacent yet the one
    // time the check ran, and by the time "Retro" was stripped later, the
    // size word itself had already been removed too (by the unconditional
    // size-word strip), leaving the code permanently orphaned. The
    // size+code pairing now runs after every other noise word, but still
    // before the size word's own unconditional removal.
    expect(guessTeamFromTitle('2016-17 England Nike Away Shirt *w/tags* XL Retro 72')).toBe('England');
    expect(guessTeamFromTitle('2014-15 France Nike Player Issue Home Shirt S Retro 57')).toBe('France');
    // Real title from a live listing: "Team: Tottenham M DN" - same
    // mechanism, just with the code coming after an all-letters (not
    // digit-gated) size+code pair instead of a numeric one.
    expect(guessTeamFromTitle('2022-23 Tottenham Nike Player Issue Third Shirt *w/tags* M Retro DN')).toBe(
      'Tottenham',
    );
  });

  it('does not let a bounded player-name-before-# strip eat backwards into the team name', () => {
    // Real title from a live listing that came back with NO team at all
    // ("team could not be determined from the available text"):
    // "2021-22 Wolves Castore Third Shirt Neto #7" - every word ahead of
    // "Neto #7" ("Wolves Castore Third Shirt") is ALSO capitalized in this
    // title-case listing, and the player-name-before-# strip used to be
    // unbounded, so it greedily consumed the entire capitalized run all
    // the way back through the team name too, wiping out the whole guess.
    expect(guessTeamFromTitle('2021-22 Wolves Castore Third Shirt Neto #7')).toBe('Wolves');
  });

  it('strips a leading "#<number> <player name>" span, not just the reverse order', () => {
    // Real title from a live casualfootballshirts.co.uk listing that came
    // back as "Real Madrid Benzema" - this retailer writes the marked
    // number BEFORE the player name ("#9 Benzema"), the opposite
    // convention from every other retailer already covered above, and
    // nothing stripped the trailing name in that direction at all.
    expect(guessTeamFromTitle('2022/23 Real Madrid Home Football Shirt (S) Adidas #9 Benzema')).toBe('Real Madrid');
  });

  it('does not read a manufacturer sitting right before a marked number as the player name to strip', () => {
    // The actual root cause behind the Real Madrid case above: "Adidas"
    // sat immediately before "#9" with nothing else between them, so the
    // existing (pre-fix) before-# strip read "Adidas" as if it WERE the
    // player name and consumed "Adidas #9" whole - leaving "Benzema"
    // behind with no "#9" left for the after-# strip to anchor on. Every
    // known manufacturer is now excluded from both strips the same way
    // kit words already were. ("Nike" at the front is stripped by this
    // function's separate leading-manufacturer handling, unrelated to
    // this fix - included here as a real title shape, not to test that.)
    expect(guessTeamFromTitle('Nike Real Madrid Home Shirt Adidas #9 Benzema')).toBe('Real Madrid');
  });

  it('strips a "#<number> <Initial>. <Surname>" player tag, not just a bare surname', () => {
    // Real footballfinery.co.uk listing: "...Nike #11 P. Coutinho" was
    // surviving as "Brazil P. Coutinho" - "P." (a bare capital letter plus
    // a period, no lowercase letters at all) didn't match either #-marked
    // strip's own per-word pattern (`\p{Lu}[\p{Ll}']+` required at least
    // one lowercase letter), so neither word of the name got stripped. The
    // real, worse knock-on effect (see buildKickioProfile's own test
    // below): normalizePlayerName then saw "P."/"Coutinho" still sitting
    // in the TEAM guess and wrongly treated them as team-name tokens,
    // wiping the separately-extracted player name down to null too.
    expect(
      guessTeamFromTitle('2016/17 Brazil Home Football Shirt (M) Nike #11 P. Coutinho'),
    ).toBe('Brazil');
  });

  it("strips a manufacturer's casualwear product line and garment-type words, not just shirt-specific ones", () => {
    // Real title from a live listing: "Team: Manchester United Essentials
    // 1/4 Zip Sweatshirt" - "Essentials" is adidas's own product-line name
    // (like "Originals"), and "1/4 Zip"/"Sweatshirt" are casualwear
    // garment-type words this retailer also sells alongside match shirts,
    // neither of which the existing shirt-specific noise-word lists cover.
    expect(guessTeamFromTitle('2024-25 Manchester United adidas Essentials 1/4 Zip Sweatshirt')).toBe(
      'Manchester United',
    );
  });

  it('strips more casualwear garment words and a manufacturer product line', () => {
    // Real titles from live listings: "Team: Arsenal Graphic Tee" and
    // "Team: Liverpool Presentation Jacket" - "Tee"/"Jacket" are more
    // non-shirt garment types this retailer sells, and "Graphic"/
    // "Presentation" describe the garment style, not the team.
    expect(guessTeamFromTitle('2009-10 Arsenal Nike Graphic Tee XXL 355064-62')).toBe('Arsenal');
    expect(guessTeamFromTitle('2025-26 Liverpool adidas Presentation Jacket *w/tags*')).toBe('Liverpool');
    // Real title from a live listing: "Team: Norway Energy" - "Energy" is
    // Nike's own product-line name, the same family as adidas's
    // "Originals"/"Essentials" above.
    expect(guessTeamFromTitle('2026 Norway Nike Energy Shirt *As New* L IH1869-001')).toBe('Norway');
  });

  it('strips a short bare trailing number when a kit-type word in the raw title proves it is a stock code, not a club number', () => {
    // Real titles from live listings: "Team: Sevilla 83" and "Team:
    // Manchester City 78" - unlike every other trailing-code case above,
    // these have no adjacent size word at all to anchor a strip on, so a
    // short bare number here is genuinely ambiguous with a real club
    // number (Hannover 96) on shape alone. The distinguishing signal is
    // word ORDER in the raw title: a real club number always sits
    // immediately next to the team name, before any kit-type word: a
    // trailing number that comes AFTER one is this retailer's own stock
    // code instead.
    expect(guessTeamFromTitle("2019 Sevilla Nike 'Antonio Puerta Trophy' Home Shirt 83")).toBe('Sevilla');
    expect(guessTeamFromTitle('2025-26 Manchester City Puma Home Shirt L/S *w/tags* 78')).toBe('Manchester City');
  });

  it('leaves a bare trailing number alone when there is no kit-type word anywhere to prove it is a stock code', () => {
    // Guards the new short-bare-number strip against being too broad: with
    // no kit-type word in the title at all, there's no evidence either
    // way, so it stays conservative and leaves the number untouched -
    // exactly like a real club number would look on its own.
    expect(guessTeamFromTitle('Arsenal 96')).toBe('Arsenal 96');
  });

  it("strips a manufacturer's jacket product-line name and a youth size marker", () => {
    // Real title from a live listing: "Team: Wrexham Anthem Heritage" -
    // "Anthem Heritage" is Macron's own jacket product-line name, the
    // same family as "Presentation" above, surviving even once "Jacket"
    // itself was already being stripped.
    expect(guessTeamFromTitle('2026-27 Wrexham Macron Anthem Heritage Jacket')).toBe('Wrexham');
    // Real title from a live listing: "Team: Aberdeen Y" - "Y" (youth) is
    // this retailer's own size marker alongside the standard range, not
    // previously recognized as a size at all.
    expect(guessTeamFromTitle('1987-90 Aberdeen Umbro Home Shirt Y')).toBe('Aberdeen');
  });

  it('strips a short bare trailing letter code the same way as a short bare number, backed by the same kit-word-order evidence', () => {
    // Real title from a live listing: "Team: Atletico Madrid HJ" - same
    // mechanism as the "Sevilla 83"/"Manchester City 78" numeric cases
    // above, just with a 2-letter all-caps code instead of digits - too
    // short for the unconditional 4+ letter all-caps strip, which has no
    // other evidence to rely on and so has to stay conservative.
    expect(guessTeamFromTitle('2025-26 Atletico Madrid Nike Third Shirt *w/tags* HJ')).toBe('Atletico Madrid');
  });

  it('leaves a short bare trailing letter code alone when there is no kit-type word anywhere to prove it is a stock code', () => {
    // Guards the new short-code strip against being too broad, the same
    // way the bare-number guard above does.
    expect(guessTeamFromTitle('Arsenal HJ')).toBe('Arsenal HJ');
  });

  it('strips a trailing "<player name> #<number>" back-print when the name has a letter outside the old À-ÿ range', () => {
    // Confirmed on a real listing surviving as "Manchester United
    // Ibrahimović" - the "#"-marked strip previously only matched
    // A-Za-zÀ-ÿ, which excludes Eastern/Central European letters like "ć"
    // (Latin Extended-A, not Latin-1 Supplement), so it silently failed to
    // match the whole name and left it attached to the team guess.
    expect(guessTeamFromTitle('2016-17 Manchester United adidas Away Shirt Ibrahimović #9')).toBe(
      'Manchester United',
    );
  });

  it('strips an unmarked trailing "<player name> <number>" back-print, not just the "#"-marked form', () => {
    // Same underlying name, without a "#" marker this time - covers the
    // bare back-print shape too, not just the letter-range fix above.
    expect(guessTeamFromTitle('2016-17 Manchester United adidas Away Shirt Ibrahimović 9')).toBe(
      'Manchester United',
    );
  });

  it('does not let the unmarked player-tag strip reach across a quoted aside', () => {
    // "Trophy'" is capitalized and directly adjacent to "Home", so a
    // multi-word version of the new strip could walk backwards into the
    // quoted special-edition name and delete its closing quote, breaking
    // the later quoted-aside strip. Limited to exactly one preceding word
    // so it can't.
    expect(guessTeamFromTitle("2019 Sevilla Nike 'Antonio Puerta Trophy' Home Shirt 83")).toBe('Sevilla');
  });

  it('leaves an unmarked trailing "<word> <number>" alone when there is no kit-type word anywhere to prove it is a player tag', () => {
    // Same guard as the stock-code and letter-code cases above - without a
    // kit word anywhere in the title, this is genuinely ambiguous with a
    // real club number (Hannover 96), so it's left alone.
    expect(guessTeamFromTitle('Arsenal 96')).toBe('Arsenal 96');
  });

  it('strips a club competition name being commemorated, not just a national-team tournament', () => {
    // Real title from a live listing: "Team: Southampton FA Cup" - a "30th
    // Anniversary" shirt commemorating an FA Cup win, same bug shape as
    // the World Cup/Euros strip above but for a club competition instead
    // of a national tournament.
    expect(guessTeamFromTitle("2006 Southampton FA Cup 30th Anniversary Home Shirt")).toBe('Southampton');
  });

  it('strips "Drill" the same way as "Graphic"/"Presentation" - a training-top style word, not the team', () => {
    // Real title from a live listing: "Team: Manchester United Drill" -
    // same shape as "Wrexham Anthem Heritage" above, surviving even once
    // "Top" itself was already being stripped by the garment-word strip.
    expect(guessTeamFromTitle('1992-93 Manchester United Umbro Drill Top')).toBe('Manchester United');
  });

  it('strips "Waterproof", another training-top style word, the same way', () => {
    // Real title, found while auditing Kickio's Type enum for training-
    // shirt coverage: "1990-92 AC Milan adidas Waterproof Training Top M"
    // was surviving as "AC Milan Waterproof".
    expect(guessTeamFromTitle('1990-92 AC Milan adidas Waterproof Training Top M')).toBe('AC Milan');
  });

  it('strips "Walkout"/"Walk-Out", this retailer\'s own pre-match tunnel-wear product line', () => {
    // Real titles: "2019-20 Liverpool New Balance Walkout Jacket *w/tags*
    // XL MJ931002" was surviving as "Liverpool Walkout", and "2009 Italy
    // Puma Confederations Cup Walk-Out Pants *BNIB* XL 736053-002" (the
    // hyphenated spelling) as "Italy Walk-Out Pants" - same style-word
    // shape as "Drill"/"Waterproof" above, just spelled two ways.
    expect(guessTeamFromTitle('2019-20 Liverpool New Balance Walkout Jacket *w/tags* XL MJ931002')).toBe(
      'Liverpool',
    );
    expect(
      guessTeamFromTitle('2009 Italy Puma Confederations Cup Walk-Out Pants *BNIB* XL 736053-002'),
    ).toBe('Italy');
  });

  it('strips "Academy Pro", Nike\'s own kids\'-range product line', () => {
    // Real title: "2025 England Nike Academy Pro Pre-Match Shirt *w/tags*
    // FZ9709-407" was surviving as "England Academy Pro".
    expect(guessTeamFromTitle('2025 England Nike Academy Pro Pre-Match Shirt *w/tags* FZ9709-407')).toBe(
      'England',
    );
  });

  it('strips Nike\'s "Dri-FIT" fabric-technology branding rather than leaking half of it into the team', () => {
    // Real title: "2025-26 Barcelona Nike x Kobe Dri-FIT 1/4 Zip Training
    // Top *w/tags* IO4253-085" was surviving as "Barcelona FIT" - the
    // collab-name strip below (anchored to "x <Capitalized word>", up to
    // 3 repetitions) was greedily matching "x Kobe " and then also "Dri-"
    // as a second fake collab word (its lowercase-letter class matches
    // the hyphen, so it stopped right before the uppercase "FIT"),
    // stranding "FIT" alone. Stripping "Dri-FIT" as one atomic token
    // earlier in the chain avoids handing the collab strip anything to
    // partially eat.
    expect(
      guessTeamFromTitle('2025-26 Barcelona Nike x Kobe Dri-FIT 1/4 Zip Training Top *w/tags* IO4253-085'),
    ).toBe('Barcelona');
  });

  it('generalises the "1/4 Zip" strip to any "<digit>/<digit> Zip" shape, including a "CL " edition marker in front', () => {
    // Real title: "2007-08 AC Milan adidas CL 1/2 Zip Training Top *BNIB*
    // M 689871" was surviving as "AC Milan CL 1/2 Zip" - the old strip
    // was hardcoded to the literal "1/4 Zip" shape only, so it neither
    // matched "1/2 Zip" nor had any handling for the "CL" (Champions
    // League edition) marker directly in front of it.
    expect(
      guessTeamFromTitle('2007-08 AC Milan adidas CL 1/2 Zip Training Top *BNIB* M 689871'),
    ).toBe('AC Milan');
  });

  it('strips a quoted two-digit retro season symmetrically, including its closing quote', () => {
    // Real title: "Middlesbrough Errea '94-95' Retro Walkout Jacket
    // *w/tags* SG6Z6Z00580MDL" was surviving as "Middlesbrough '" - the
    // short two-digit-season strip's leading "'?" only ever consumed the
    // OPENING quote, never a closing one after the second digit group, so
    // the lone trailing quote was left behind as orphaned punctuation
    // once everything else around it had been correctly stripped.
    expect(
      guessTeamFromTitle("Middlesbrough Errea '94-95' Retro Walkout Jacket *w/tags* SG6Z6Z00580MDL"),
    ).toBe('Middlesbrough');
  });

  it('strips "Pants"/"Trousers"/"Bottoms"/"Tracksuit" the same way as other garment words', () => {
    // Real titles: once "Walk-Out"/"Walkout" (above) is stripped, "Italy
    // Walk-Out Pants" and "2024-25 Hull City Kappa Walkout Tracksuit
    // Bottoms *BNIB* 37216IW" were still leaking "Pants"/"Tracksuit
    // Bottoms" into the guess - these garment-type words were simply
    // missing from the same strip that already covers "Shirt"/"Jacket"/
    // "Sweatshirt"/"Hoodie".
    expect(
      guessTeamFromTitle('2009 Italy Puma Confederations Cup Walk-Out Pants *BNIB* XL 736053-002'),
    ).toBe('Italy');
    expect(
      guessTeamFromTitle('2024-25 Hull City Kappa Walkout Tracksuit Bottoms *BNIB* 37216IW'),
    ).toBe('Hull City');
  });

  it('does not read a numeric stock code\'s own internal "####-##" run as a season', () => {
    // Real title from a live listing: "Team: Italy 76" - the retailer's
    // own numeric SKU "765650-02" happens to contain a run ("5650-02")
    // shaped exactly like a season span, and an unguarded season regex
    // was matching and stripping just that middle run, leaving only the
    // leading "76" of the code behind attached to the team.
    expect(guessTeamFromTitle('2022-23 Italy Puma Away Shirt *w/tags* 765650-02')).toBe('Italy');
  });

  it('strips a trailing stock code that mixes letters, digits, and a hyphen', () => {
    // Real title from a live listing: "Team: Birmingham BM" - same
    // underlying season-regex bug as "Italy 76" above ("BM0071-459"
    // contains "0071-459", shaped like a season span), but here the
    // leftover fragment kept a couple of the code's own leading letters
    // too, so it needed a real strip for the whole hyphenated shape once
    // the season regex stopped silently absorbing most of it by accident.
    expect(guessTeamFromTitle('2025-26 Birmingham Nike Home Shirt *BNIB* BM0071-459')).toBe('Birmingham');
  });

  it('does not let the "x <collab name>" strip eat into an unrelated trailing stock code', () => {
    // Real title from a live listing: "Team: Manchester United 7536" -
    // the collab-name strip's per-word pattern previously allowed a bare
    // capital letter with nothing after it to count as a whole "word", so
    // it was greedily eating "I" and "V" off the front of the unrelated
    // trailing stock code "IV7536" as two more fake collab-name words (on
    // top of the real "George"), stranding the digits with nothing left
    // to anchor the later code strips on.
    expect(
      guessTeamFromTitle(
        '2024-25 Manchester United adidas Originals x George Best Track Pants #7 *BNIB* IV7536',
      ),
    ).toBe('Manchester United');
  });

  it('strips a size letter + hyphenated letters-then-digits stock code together', () => {
    // Real title from a live listing: "Team: Rangers M RAN-002SSA" - the
    // size+code pair strip's character class didn't allow a hyphen, so it
    // couldn't reach a code shaped like this even with a size letter
    // right in front of it to anchor on; needed the same generalized
    // hyphenated-code strip that fixed "Italy 76"/"Birmingham BM" above,
    // broadened to also cover this "letters-hyphen-alnum" shape (not just
    // "digits-hyphen-digits").
    expect(guessTeamFromTitle('2019-20 Rangers Hummel Away Shirt *w/tags* M RAN-002SSA')).toBe('Rangers');
  });

  it('does not strip "New" out of the manufacturer name "New Balance"', () => {
    // Real title from a live listing: "Team: Liverpool Balance" - the
    // condition-word strip's bare "New" alternative was matching inside
    // "New Balance" before the manufacturer loop ever got a chance to see
    // the whole phrase, leaving "Balance" behind once "New" alone had
    // already been removed from it.
    expect(guessTeamFromTitle('2017-18 Liverpool New Balance Home Shirt')).toBe('Liverpool');
  });

  it('cleans up an empty quote pair left behind once its content was already stripped', () => {
    // Real title from a live listing: "Team: Liverpool Balance ''" - the
    // quoted-aside strip required at least one character between the
    // quotes ("+"), but the digit+"Years" strip earlier in the chain had
    // already emptied out "125 Years" from inside the quotes by the time
    // this one ran, so it couldn't match (let alone remove) the now-empty
    // pair, leaving the bare quote marks behind as their own leftover
    // junk on top of the "New Balance" bug above.
    expect(
      guessTeamFromTitle("2017-18 Liverpool New Balance '125 Years' Home Shirt Lallana #20 XL"),
    ).toBe('Liverpool');
  });

  it('strips "Staff Issue" and a coat\'s own style words ("Padded"/"Rain"), not just "Coat" itself', () => {
    // Real title from a live listing: "Team: Juventus Staff Issue Padded
    // Rain Coat" - "Coat" wasn't even in the garment-word strip list at
    // all (only "Jacket" was, despite both mapping to the same
    // Jackets/Coats category), and "Staff Issue"/"Padded"/"Rain" weren't
    // recognised as style/issue-type words the way "Player Issue"/
    // "Graphic"/"Presentation" already were.
    expect(guessTeamFromTitle('1990-91 Juventus Kappa Staff Issue Padded Rain Coat *w/tags* XL')).toBe(
      'Juventus',
    );
  });

  it('strips "Terrace Icons", another manufacturer product-line name', () => {
    // Real title from a live listing: "Team: Juventus Terrace Icons" -
    // same shape as "Anthem Heritage"/"Originals" above.
    expect(guessTeamFromTitle('2024-25 Juventus adidas Terrace Icons Hoodie *w/tags* M')).toBe('Juventus');
  });

  it('strips a longer hyphenated stock code than the first version of this strip allowed for', () => {
    // Real title from a live listing: "Team: Juventus 95000JV-000" - 7
    // characters ahead of the hyphen, longer than the "Italy 76"/
    // "Birmingham BM" fix's original 1-6 character cap allowed.
    expect(guessTeamFromTitle('1994-95 Juventus Kappa Basic Home Shirt *BNIB* 95000JV-000')).toBe(
      'Juventus',
    );
  });

  it('does not read ordinary kit/noise words right before a marked number as if they were a player name', () => {
    // Real title from a live listing: "Team: Athletic Bilbao Match" - a
    // blank/number-only match-issue shirt with no real player name at
    // all. Without a noise-word exclusion on this strip's own word-slots
    // (mirroring PLAYER_NAME_NOISE_WORDS below, for the same reason),
    // "Issue Home Shirt" - three ordinary, unrelated capitalized words,
    // not a name - was being read as if it were the player name right
    // before "#5" and stripped along with it, taking "Issue" with it
    // before the "Match Issue" phrase strip ever got a chance to see it
    // as a whole phrase.
    expect(guessTeamFromTitle('1992-94 Athletic Bilbao Match Issue Home Shirt #5')).toBe('Athletic Bilbao');
  });

  it('strips "x <manufacturer>" even when the manufacturer is written lowercase', () => {
    // Real title from a live listing: "Team: Manchester United x
    // Ultimate365 Tour WIND.RDY" - the "x <collab name>" strip requires a
    // genuinely capitalized word after "x" by design (so it can't mistake
    // ordinary lowercase text for a collab name), which correctly leaves
    // "x adidas" (lowercase) alone rather than risk that - but then
    // nothing else removed the bare "x" once the MANUFACTURERS loop
    // separately (and correctly) stripped "adidas" on its own.
    expect(
      guessTeamFromTitle('2025-26 Manchester United x adidas Ultimate365 Tour WIND.RDY Hoodie'),
    ).toBe('Manchester United');
  });

  it('strips "TFG", a manufacturer this retailer\'s own vendor list has but this codebase\'s MANUFACTURERS list was missing', () => {
    // Real title: "2002-03 Wrexham TFG Match Issue Third Shirt" was
    // surviving as "Wrexham TFG" - confirmed via
    // vintagefootballshirts.com/collections/vendors?q=TFG that TFG is one
    // of this retailer's own vendor/manufacturer facets, not a stray word.
    expect(guessTeamFromTitle('2002-03 Wrexham TFG Match Issue Third Shirt')).toBe('Wrexham');
  });

  it('strips "Limited Edition" the same way as "Centenary"/"Anniversary"/"Jubilee"', () => {
    // Real title: "2013 Madureira Limited Edition 'Che Guevara 50 Years'
    // GK Shirt" was surviving as "Madureira Limited Edition" once the
    // quoted aside itself was already being stripped correctly.
    expect(
      guessTeamFromTitle("2013 Madureira Limited Edition 'Che Guevara 50 Years' GK Shirt"),
    ).toBe('Madureira');
  });

  it('widens the hyphenated stock-code strip to a 9+ character prefix', () => {
    // Real title: "2025-26 West Ham Umbro Away Shirt L/S *w/tags* XXXL
    // TM12552NS-030" was surviving as "West Ham TM12552NS-030" - the
    // 9-character prefix "TM12552NS" exceeded the strip's original 8-
    // character limit.
    expect(
      guessTeamFromTitle('2025-26 West Ham Umbro Away Shirt L/S *w/tags* XXXL TM12552NS-030'),
    ).toBe('West Ham');
  });
});

describe('guessTeamFromTitle - footballfinery.co.uk fixes', () => {
  it('strips a bare "Number Name" player tag and a dangling bare-space season fragment, only for this hostname', () => {
    // Real listing title: "2015 16 PSG Home Football Shirt M Nike 10
    // Ibrahimovic – Football Finery" - this site's own <title> tag drops
    // the separator out of BOTH a multi-season range (see
    // repairSeasonSpacing) and an unmarked player tag at once, each
    // leaving its own distinct leftover noise in the team guess:
    // "2015 16" left a dangling "16" once the existing bare-4-digit-year
    // strip removed "2015" alone (no "/" for its own "####-##"/"####/##"
    // season strip to match on), and "10 Ibrahimovic" (number before
    // name, no "#") isn't the order the existing player-tag strip
    // handles at all.
    expect(
      guessTeamFromTitle(
        '2015 16 PSG Home Football Shirt M Nike 10 Ibrahimovic – Football Finery',
        'footballfinery.co.uk',
      ),
    ).toBe('PSG');
  });

  it('leaves both the season fragment and the bare player tag untouched on a different/no hostname', () => {
    // Same shape, but without the confirming hostname - neither fix
    // should fire, since both are scoped narrowly to this one site.
    expect(
      guessTeamFromTitle('2015 16 PSG Home Football Shirt M Nike 10 Ibrahimovic – Football Finery'),
    ).toBe('16 PSG M 10 Ibrahimovic');
  });

  it('leaves the real team name intact even when an unrelated adjacent 4-digit/2-digit pair is not a real season', () => {
    // Guards against the same "2021 05" false-positive repairSeasonSpacing
    // itself guards against (see its own test) - normalizeSeason's
    // century-rollover math alone would otherwise treat this as a
    // "plausible" (if absurd, 84-season) span. stripBareSeasonFragment
    // correctly declines to touch "2021 05" here (over its own 12-year
    // cap), so it survives into the rest of the pipeline as ordinary
    // noise - "Shirt" and the leftover digits/word are cleared out by
    // the SAME existing stripping every other title already goes
    // through, leaving the real team name untouched either way.
    expect(guessTeamFromTitle('Arsenal Shirt 2021 05 Edition', 'footballfinery.co.uk')).toBe('Arsenal');
  });
});

describe('matchKickioTeam', () => {
  const teams = [
    { name: 'Arsenal', slug: 'arsenal' },
    { name: 'Real Madrid', slug: 'real-madrid' },
    { name: 'Saint-Étienne', slug: 'saint-etienne' },
    { name: 'Manchester United', slug: 'manchester-united' },
  ];

  it('matches exactly, case-insensitively', () => {
    expect(matchKickioTeam('arsenal', teams)).toEqual({ name: 'Arsenal', slug: 'arsenal', matchType: 'exact' });
  });

  it('matches after normalizing accents/punctuation when there is no exact match', () => {
    // "Saint Etienne" (no accent, no hyphen) doesn't exactly equal Kickio's
    // "Saint-Étienne", but normalizes to the same thing.
    expect(matchKickioTeam('Saint Etienne', teams)).toEqual({
      name: 'Saint-Étienne',
      slug: 'saint-etienne',
      matchType: 'normalized',
    });
  });

  it('matches after stripping a club-designator word', () => {
    expect(matchKickioTeam('Real Madrid CF', teams)).toEqual({
      name: 'Real Madrid',
      slug: 'real-madrid',
      matchType: 'normalized',
    });
  });

  it('returns null for a genuinely unmatched guess, rather than guessing at the closest one', () => {
    // Deliberately no fuzzy/trigram fallback, and no local alias entry for
    // this one - a guess with no exact/normalized/alias/containment match
    // stays unmatched rather than guessed at.
    expect(matchKickioTeam('Totally Unknown FC', teams)).toBeNull();
  });

  describe('local alias list (TEAM_ALIASES)', () => {
    it('resolves a known well-known abbreviation via the local alias list', () => {
      // "Man Utd" is a real alias Kickio's own (inaccessible) team_aliases
      // table would also resolve - this file can't see that table, but
      // curates a small local list of confirmed common cases instead (see
      // TEAM_ALIASES).
      expect(matchKickioTeam('Man Utd', teams)).toEqual({
        name: 'Manchester United',
        slug: 'manchester-united',
        matchType: 'alias',
      });
    });

    it('resolves "USA" to "United States" - the real gap found in a live stuck sale', () => {
      const usaTeams = [{ name: 'United States', slug: 'united-states' }, { name: 'Arsenal', slug: 'arsenal' }];
      expect(matchKickioTeam('USA', usaTeams)).toEqual({
        name: 'United States',
        slug: 'united-states',
        matchType: 'alias',
      });
    });

    it('is case-insensitive and tolerant of punctuation, via the same normalization the rest of matching uses', () => {
      const usaTeams = [{ name: 'United States', slug: 'united-states' }];
      expect(matchKickioTeam('usa', usaTeams)).toEqual({
        name: 'United States',
        slug: 'united-states',
        matchType: 'alias',
      });
    });

    it('resolves "Dortmund" to "Borussia Dortmund" - a real stuck sale', () => {
      const dortmundTeams = [{ name: 'Borussia Dortmund', slug: 'borussia-dortmund' }];
      expect(matchKickioTeam('Dortmund', dortmundTeams)).toEqual({
        name: 'Borussia Dortmund',
        slug: 'borussia-dortmund',
        matchType: 'alias',
      });
    });

    it('resolves "Benfica" to "SL Benfica" - a real stuck sale', () => {
      const benficaTeams = [{ name: 'SL Benfica', slug: 'sl-benfica' }];
      expect(matchKickioTeam('Benfica', benficaTeams)).toEqual({
        name: 'SL Benfica',
        slug: 'sl-benfica',
        matchType: 'alias',
      });
    });

    it('resolves "West Ham" to "West Ham United" - a real stuck sale', () => {
      const westHamTeams = [{ name: 'West Ham United', slug: 'west-ham-united' }];
      expect(matchKickioTeam('West Ham', westHamTeams)).toEqual({
        name: 'West Ham United',
        slug: 'west-ham-united',
        matchType: 'alias',
      });
    });

    it('resolves "Anderlecht" to "RSC Anderlecht" - a real stuck sale', () => {
      const andTeams = [{ name: 'RSC Anderlecht', slug: 'rsc-anderlecht' }];
      expect(matchKickioTeam('Anderlecht', andTeams)).toEqual({
        name: 'RSC Anderlecht',
        slug: 'rsc-anderlecht',
        matchType: 'alias',
      });
    });

    it('stays unmatched when the alias is known but its canonical team is not in this deployment\'s own live list', () => {
      // A real, distinct failure mode from "Totally Unknown FC" above -
      // the alias itself resolved, but the team it points to isn't in the
      // list this caller was given, so there's nothing to return.
      expect(matchKickioTeam('USA', teams)).toBeNull();
    });
  });

  it('returns null for a blank guess', () => {
    expect(matchKickioTeam('', teams)).toBeNull();
    expect(matchKickioTeam('   ', teams)).toBeNull();
  });

  describe('containment fallback', () => {
    it('matches a short form that is unambiguously contained in exactly one canonical name', () => {
      // Confirmed directly against Kickio's live team list: "Leeds" and
      // "Blackburn" each match exactly one real team there ("Leeds
      // United", "Blackburn Rovers") - no other team name contains
      // either word, so this is safe to accept without a gender
      // tiebreaker or any other extra evidence.
      const leedsTeams = [{ name: 'Leeds United', slug: 'leeds-united' }, { name: 'Arsenal', slug: 'arsenal' }];
      expect(matchKickioTeam('Leeds', leedsTeams)).toEqual({
        name: 'Leeds United',
        slug: 'leeds-united',
        matchType: 'contained',
      });

      const blackburnTeams = [{ name: 'Blackburn Rovers', slug: 'blackburn-rovers' }];
      expect(matchKickioTeam('Blackburn', blackburnTeams)).toEqual({
        name: 'Blackburn Rovers',
        slug: 'blackburn-rovers',
        matchType: 'contained',
      });
    });

    it('breaks a tie between a men\'s and women\'s team of the same name using the profile\'s own gender', () => {
      // Confirmed directly against Kickio's live team list: "Tottenham"
      // alone matches BOTH "Tottenham Hotspur" and "Tottenham Hotspur
      // Women" there - genuinely ambiguous by containment alone, so the
      // already-resolved gender field is used to pick between them
      // rather than guessing.
      const spursTeams = [
        { name: 'Tottenham Hotspur', slug: 'tottenham-hotspur' },
        { name: 'Tottenham Hotspur Women', slug: 'tottenham-hotspur-women' },
      ];
      expect(matchKickioTeam('Tottenham', spursTeams, 'Mens')).toEqual({
        name: 'Tottenham Hotspur',
        slug: 'tottenham-hotspur',
        matchType: 'contained',
      });
      expect(matchKickioTeam('Tottenham', spursTeams, 'Womens')).toEqual({
        name: 'Tottenham Hotspur Women',
        slug: 'tottenham-hotspur-women',
        matchType: 'contained',
      });
    });

    it('resolves "Rangers" via normalized equality, not containment, despite 9+ real teams sharing the word', () => {
      // Confirmed directly against Kickio's live team list: "Rangers"
      // alone is a SUBSTRING of 9+ real, unrelated teams there (Carrick
      // Rangers, Queens Park Rangers, Rangers FC (HK), Rangers du Congo,
      // ...), which would make blind containment matching genuinely
      // ambiguous - but "Rangers FC" is the only one of them whose name
      // normalizes down to exactly "rangers" (stripping "FC" as a bare
      // club-designator suffix; none of the others have just a
      // designator word and nothing else), so the existing normalized-
      // equality step above already resolves this correctly on its own,
      // before containment ever needs to run.
      const rangersTeams = [
        { name: 'Rangers FC', slug: 'rangers-fc' },
        { name: 'Queens Park Rangers', slug: 'queens-park-rangers' },
        { name: 'Carrick Rangers', slug: 'carrick-rangers' },
        { name: 'Rangers du Congo', slug: 'rangers-du-congo' },
      ];
      expect(matchKickioTeam('Rangers', rangersTeams, 'Mens')).toEqual({
        name: 'Rangers FC',
        slug: 'rangers-fc',
        matchType: 'normalized',
      });
    });

    it('stays unmatched when a short form is genuinely ambiguous by containment, even with a gender hint', () => {
      // Unlike "Rangers" above, none of these normalize down to bare
      // "real" (each keeps its own distinguishing second word), so this
      // reaches the containment step - where it's genuinely ambiguous
      // among three real, unrelated clubs, and none of them differ by
      // "Women" either, so the gender tiebreaker can't help. Guessing
      // among them would risk a confidently-wrong match, worse than
      // staying unmatched.
      const realTeams = [
        { name: 'Real Madrid', slug: 'real-madrid' },
        { name: 'Real Sociedad', slug: 'real-sociedad' },
        { name: 'Real Betis', slug: 'real-betis' },
      ];
      expect(matchKickioTeam('Real', realTeams, 'Mens')).toBeNull();
    });

    it('does not match a canonical name shorter than the containment length floor', () => {
      // Same length guard match_team_smart's own containment step uses -
      // a very short canonical name is too easy to coincidentally contain
      // (or be contained by) an unrelated guess.
      const shortNameTeams = [{ name: 'PSV', slug: 'psv' }];
      expect(matchKickioTeam('PSV Eindhoven', shortNameTeams)).toBeNull();
    });
  });
});

describe('debugMatchKickioTeam', () => {
  it('reports the exact match and an empty candidate list, same result as matchKickioTeam itself', () => {
    const teams = [{ name: 'Arsenal', slug: 'arsenal' }, { name: 'Real Madrid', slug: 'real-madrid' }];
    const debug = debugMatchKickioTeam('arsenal', teams);

    // Every step runs independently here (unlike matchKickioTeam's own
    // early-return chain) so a debug caller can see what EACH step found,
    // not just whichever one happened to win - "Arsenal" trivially
    // normalizes to itself too, so normalizedMatch finds the same team,
    // not null.
    expect(debug.exactMatch).toEqual({ name: 'Arsenal', slug: 'arsenal' });
    expect(debug.normalizedMatch).toEqual({ name: 'Arsenal', slug: 'arsenal' });
    expect(debug.containmentCandidates).toEqual([{ name: 'Arsenal', slug: 'arsenal', country: null }]);
    expect(debug.result).toEqual({ name: 'Arsenal', slug: 'arsenal', matchType: 'exact' });
  });

  it('lists every containment candidate, even the ones matchKickioTeam itself gives up on for being ambiguous', () => {
    // Same fixture as matchKickioTeam's own "stays unmatched when
    // genuinely ambiguous" test - the whole point of this diagnostic is
    // seeing WHY it's null, not just that it is.
    const realTeams = [
      { name: 'Real Madrid', slug: 'real-madrid' },
      { name: 'Real Sociedad', slug: 'real-sociedad' },
      { name: 'Real Betis', slug: 'real-betis' },
    ];
    const debug = debugMatchKickioTeam('Real', realTeams, 'Mens');

    expect(debug.result).toBeNull();
    expect(debug.containmentCandidates.map((t) => t.name)).toEqual(['Real Madrid', 'Real Sociedad', 'Real Betis']);
    // The gender filter still "passes" all 3 - none of them are women's
    // teams, so none get excluded by a Mens filter - it just doesn't
    // narrow anything down to a single candidate, same as
    // containmentCandidates above.
    expect(debug.genderFilteredCandidates?.map((t) => t.name)).toEqual([
      'Real Madrid',
      'Real Sociedad',
      'Real Betis',
    ]);
  });

  it("surfaces the guess's own codepoints - catches an invisible/non-ASCII character a UI would render identically to a normal one", () => {
    // U+00A0 (non-breaking space) instead of a normal space - visually
    // indistinguishable from "Real Madrid" in any UI, but a different
    // string entirely.
    const teams = [{ name: 'Real Madrid', slug: 'real-madrid' }];
    const debug = debugMatchKickioTeam('Real Madrid', teams);

    expect(debug.guessCodePoints).toContain(0x00a0);
    // Still resolves correctly here - normalizeKickioTeamName's own
    // [^a-z0-9 ] strip already turns U+00A0 into a plain space on both
    // sides, so this specific character doesn't itself break the match;
    // the point is that debug surfaces it for inspection regardless.
    expect(debug.result).toEqual({ name: 'Real Madrid', slug: 'real-madrid', matchType: 'normalized' });
  });

  it('includes each containment candidate\'s country, for telling apart same-named teams in different leagues', () => {
    const teams = [
      { name: 'Newcastle United', slug: 'newcastle-united', country: 'England' },
      { name: 'Newcastle United Jets', slug: 'newcastle-jets', country: 'Australia' },
    ];
    const debug = debugMatchKickioTeam('Newcastle', teams);

    expect(debug.result).toBeNull(); // genuinely ambiguous - both contain "Newcastle" as a whole word
    expect(debug.containmentCandidates).toEqual([
      { name: 'Newcastle United', slug: 'newcastle-united', country: 'England' },
      { name: 'Newcastle United Jets', slug: 'newcastle-jets', country: 'Australia' },
    ]);
  });

  it('reports the local alias step separately - target resolved and unresolved cases', () => {
    const teams = [{ name: 'Manchester United', slug: 'manchester-united' }];
    const resolved = debugMatchKickioTeam('Man Utd', teams);
    expect(resolved.aliasTarget).toBe('Manchester United');
    expect(resolved.aliasMatch).toEqual({ name: 'Manchester United', slug: 'manchester-united' });
    expect(resolved.result).toEqual({ name: 'Manchester United', slug: 'manchester-united', matchType: 'alias' });

    const noAliasEntry = debugMatchKickioTeam('Totally Unknown FC', teams);
    expect(noAliasEntry.aliasTarget).toBeNull();
    expect(noAliasEntry.aliasMatch).toBeNull();

    const unresolvedTarget = debugMatchKickioTeam('USA', teams);
    expect(unresolvedTarget.aliasTarget).toBe('United States');
    expect(unresolvedTarget.aliasMatch).toBeNull();
    expect(unresolvedTarget.result).toBeNull();
  });
});

describe('stripTitleSubtitle', () => {
  it('cuts at a lone trailing dash/pipe site-name suffix, same as before', () => {
    expect(stripTitleSubtitle('Beckham 7 - Some Retailer')).toBe('Beckham 7');
    expect(stripTitleSubtitle('Beckham 7 | Some Retailer')).toBe('Beckham 7');
  });

  // Confirmed in production (scraped <title>, casualfootballshirts.co.uk):
  // real titles on this retailer use " - " as an internal field separator
  // (team/season/type, size, player+number) BEFORE their own trailing site-
  // name suffix, not just as that suffix's delimiter. Cutting at the FIRST
  // dash threw away everything from the size onward, including the player
  // name and shirt number, on every single listing this retailer has -
  // confirmed via buildKickioProfile below returning null/null for titles
  // that plainly print both.
  it('cuts at the LAST delimiter, not the first, so a title with its own internal " - " separators keeps them', () => {
    const real =
      'Manchester United 1994/1995/1996 Third Shirt - Extra Large - Cantona 7\n – Casual Football Shirts';
    expect(stripTitleSubtitle(real)).toBe('Manchester United 1994/1995/1996 Third Shirt - Extra Large - Cantona 7');
  });

  it('leaves a title with no delimiter at all untouched', () => {
    expect(stripTitleSubtitle('Beckham 7')).toBe('Beckham 7');
  });
});

describe('buildKickioProfile - casualfootballshirts.co.uk real titles (the stripTitleSubtitle regression above)', () => {
  it('extracts the player name and shirt number from a real multi-dash title instead of silently dropping both', () => {
    const profile = buildKickioProfile({
      url: 'https://casualfootballshirts.co.uk/products/manchester-united-1994-1995-1996-third-shirt-xl',
      title: 'Manchester United 1994/1995/1996 Third Shirt - Extra Large - Cantona 7\n – Casual Football Shirts',
    });
    expect(profile.identity.player).toBe('Cantona');
    expect(profile.identity.number).toBe('7');
  });

  // it.each (not a for-loop with inline expects) so a regression on one
  // title can't mask another: a thrown assertion inside a for-loop stops
  // the loop dead, which is exactly what hid the Bale/Ronaldinho failures
  // below behind the Cleverley one while this was being fixed.
  it.each<[string, string, string]>([
    ['Manchester United 2012 Third Shirt - Cleverley 23 - Medium - Very Good', 'Cleverley', '23'],
    ['Barcelona 2018/2019 Home Shirt - Large - BNWT - Messi 10', 'Messi', '10'],
    ['Manchester United 2007/2008 Home Shirt - Small - Vidic 15', 'Vidic', '15'],
    ['Tottenham 2020/2021 Home Shirt - Bale 9 - Small - Good Condition Authentic Shirt', 'Bale', '9'],
    ['Brazil 2004 Home Shirt - XL- Ronaldinho 7 - Excellent Condition', 'Ronaldinho', '7'],
  ])('extracts correctly from real listing: %s', (title, player, number) => {
    const profile = buildKickioProfile({
      url: 'https://casualfootballshirts.co.uk/products/example',
      title: `${title}\n – Casual Football Shirts`,
    });
    expect(profile.identity.player).toBe(player);
    expect(profile.identity.number).toBe(number);
  });

  // Confirms the new per-segment fallbacks (for the reordered-segment
  // cases above, in both extractPlayerNumber/extractPlayerNameFromTitle
  // and guessTeamFromTitle) don't start false-positiving on this
  // retailer's many listings with no player name at all - real sampled
  // titles, none of which carry a back-printed name.
  it.each([
    'Inter Milan Away Shirt 12/13 - Good Condition',
    'Barcelona Nike Stadium Socks - Knee High - Size 8-11 UK Mens - New',
    'Manchester United 1991 Away Shirt - European Cup Winners Cup - Size 38/40',
    'Manchester United 1995-1996 Away Shorts- 30 Inch Waist - 9/10 Condition',
    'Manchester United 1999 European Home Shirt - Medium - 9/10 - Authentic 1 Star Shirt',
    'Juventus 2001-2002 home - Extra Large 8/10 Condition - Vintage Juventus Shirt',
  ])('does not invent a player/number for a real listing that genuinely has none: %s', (title) => {
    const profile = buildKickioProfile({
      url: 'https://casualfootballshirts.co.uk/products/example',
      title: `${title}\n – Casual Football Shirts`,
    });
    expect(profile.identity.player).toBeNull();
    expect(profile.identity.number).toBeNull();
  });
});

describe('buildKickioProfile - thesoccerarchive.com real titles (same mid-title player-tag bug, confirmed independently)', () => {
  // thesoccerarchive.com writes a specific unit's size as its OWN trailing
  // "- <Size>" segment whenever the title also carries the real "| The
  // Soccer Archive" site-name suffix - confirmed on these real listings -
  // which pushed the player+number tag out of the title's literal end the
  // same way casualfootballshirts.co.uk's size/condition segments do above.
  it.each<[string, string, string]>([
    ['TOTTENHAM 2013-14 HOME SHIRT - KANE 37 - S', 'Kane', '37'],
    ['ARSENAL 2000-02 HOME SHIRT - HENRY 14 - L', 'Henry', '14'],
    ['ENGLAND 2007-09 HOME SHIRT - LAMPARD 8 - M', 'Lampard', '8'],
    ['CHELSEA 2011-12 THIRD SHIRT - DROGBA 11 - 2XL', 'Drogba', '11'],
    ['BRAZIL 2008-10 KIDS HOME SHIRT - KAKA 8 - XL', 'Kaka', '8'],
    ['ENGLAND 2006-08 AWAY SHIRT - ROONEY 9 - M', 'Rooney', '9'],
  ])('extracts correctly from real listing: %s', (title, player, number) => {
    const profile = buildKickioProfile({
      url: 'https://thesoccerarchive.com/products/example',
      title: `${title} | THE SOCCER ARCHIVE`,
    });
    expect(profile.identity.player).toBe(player);
    expect(profile.identity.number).toBe(number);
    // The real bug this regression-tests wasn't just a missing player/
    // number - the same stray text corrupted the team guess badly enough
    // to break Kickio team matching entirely (deriveIdentity in
    // lib/kickioSync.ts holds the WHOLE product+sale push, not just
    // these two fields, whenever identity.team_kickio_match is null), so
    // this also confirms the team guess itself ends clean with no
    // leftover punctuation from the removed segment.
    expect(profile.identity.team).not.toMatch(/[-–—]\s*$/);
  });

  // Confirms the title shapes that DON'T carry the real site-name suffix -
  // the size itself sits where the suffix usually would ("| Medium",
  // "| XL", "| Womens L") - still extract correctly via the ordinary
  // end-anchored path, unaffected by the new mid-title fallback above.
  it.each<[string, string, string]>([
    ['NEWCASTLE UNITED 2004-05 AWAY SHIRT - SHEARER 9 | MEDIUM', 'Shearer', '9'],
    ['BARCELONA 2012-13 WOMENS AWAY SHIRT - MESSI 10 | WOMENS L', 'Messi', '10'],
    ['REAL MADRID 2004-05 KIDS HOME SHIRT - ZIDANE 5 | XL', 'Zidane', '5'],
    ['MANCHESTER UNITED 1992-94 THIRD SHIRT - CANTONA 7 | THE SOCCER ARCHIVE', 'Cantona', '7'],
    ['LIVERPOOL 2000-02 HOME SHIRT - GERRARD 17 | THE SOCCER ARCHIVE', 'Gerrard', '17'],
  ])('extracts correctly from real listing: %s', (title, player, number) => {
    const profile = buildKickioProfile({ url: 'https://thesoccerarchive.com/products/example', title });
    expect(profile.identity.player).toBe(player);
    expect(profile.identity.number).toBe(number);
  });
});

describe('extractPlayerNumber', () => {
  it('reads a "#10"-style number', () => {
    expect(extractPlayerNumber('Man Utd Away Shirt Rooney #10')).toBe('10');
  });

  it('reads a bare trailing "Name Number" with no "#" at all - the common Vinted shape', () => {
    expect(extractPlayerNumber('Man Utd Away Shirt Beckham 7')).toBe('7');
  });

  it('reads a number after an accented surname - previously broke the match entirely', () => {
    // The trailing-name regex used to exclude accented letters (À-ÿ)
    // outright, so a name like "Müller" broke the match before ever
    // reaching the number after it, not just its own extraction.
    expect(extractPlayerNumber('Bayern Home Shirt Müller 25')).toBe('25');
  });

  it('does not mistake a trailing size/noise word for a player name', () => {
    expect(extractPlayerNumber('Man Utd Away Shirt 10')).toBeNull();
  });

  it('reads "No.10", "No 10", and "Number 10" as the same marker as "#10"', () => {
    expect(extractPlayerNumber('Man Utd Away Shirt Rooney No.10')).toBe('10');
    expect(extractPlayerNumber('Man Utd Away Shirt Rooney No 10')).toBe('10');
    expect(extractPlayerNumber('Man Utd Away Shirt Rooney Number 10')).toBe('10');
    expect(extractPlayerNumber('Man Utd Away Shirt Rooney Squad Number 10')).toBe('10');
  });

  it('finds a marked number anywhere in the title, not just at the very end', () => {
    // Unlike the bare/unmarked shape, an explicit marker ("#", "No.",
    // "Number") is unambiguous enough to search for anywhere, not just
    // require it be the literal last thing in the title.
    expect(extractPlayerNumber('Rooney #10 Man Utd Away Shirt Size L')).toBe('10');
  });

  it('does not mistake a marketplace trust badge ("No.1 seller") for a squad number', () => {
    expect(extractPlayerNumber('No.1 seller! Man Utd Away Shirt')).toBeNull();
    expect(extractPlayerNumber('Number 1 rated seller - Arsenal Home Shirt')).toBeNull();
  });

  it('reads a bare trailing "Name Number" even with a " - Site Name" subtitle after it', () => {
    // Real bug: the bare trailing pattern is end-anchored, so a scraped
    // <title>'s own " - Site Name" suffix (common across many retailers,
    // not just one) meant the text never actually ended in the number at
    // all, and this returned null even though the shape was otherwise
    // identical to the already-working "Man Utd Away Shirt Beckham 7" case.
    expect(extractPlayerNumber('Man Utd Away Shirt Beckham 7 - Some Retailer')).toBe('7');
    expect(extractPlayerNumber('Man Utd Away Shirt Beckham 7 | Some Retailer')).toBe('7');
  });

  it('reads a bare "Number Name" (reverse order) only when the hostname confirms footballfinery.co.uk', () => {
    // Real listing: "2015 16 PSG Home Football Shirt M Nike 10
    // Ibrahimovic" - no "#" marker at all, and the number comes BEFORE
    // the name, the opposite order from every other confirmed site.
    expect(extractPlayerNumber('PSG Home Shirt Nike 10 Ibrahimovic', 'footballfinery.co.uk')).toBe('10');
    // Same text, no hostname (or a different one) - stays null, since
    // this order is more ambiguous in general text and only accepted
    // where it's been confirmed to actually mean a player tag.
    expect(extractPlayerNumber('PSG Home Shirt Nike 10 Ibrahimovic')).toBeNull();
    expect(extractPlayerNumber('PSG Home Shirt Nike 10 Ibrahimovic', 'some-other-site.com')).toBeNull();
  });
});

describe('extractPlayerNameFromTitle', () => {
  it('reads a multi-word name from a "#10"-style title', () => {
    expect(extractPlayerNameFromTitle('Man Utd Away Shirt Cristiano Ronaldo #7')).toBe('Cristiano Ronaldo');
  });

  it('reads a bare trailing "Name Number" with no "#" at all - the common Vinted shape', () => {
    // Previously only the "#" pattern was supported, so this exact real-
    // world shape - a plain single-surname back print typed straight into
    // the title - found the number (extractPlayerNumber already accepted
    // it) but silently dropped the name half of the same listing.
    expect(extractPlayerNameFromTitle('Man Utd Away Shirt Beckham 7')).toBe('Beckham');
  });

  it('reads an accented surname from the bare trailing shape', () => {
    expect(extractPlayerNameFromTitle('Bayern Home Shirt Müller 25')).toBe('Müller');
  });

  it('returns null rather than a trailing size/noise word', () => {
    expect(extractPlayerNameFromTitle('Man Utd Away Shirt 10')).toBeNull();
  });

  it('reads a multi-word name before "No.10"/"Number 10"/"Squad Number 10" the same as "#10"', () => {
    expect(extractPlayerNameFromTitle('Man Utd Away Shirt Del Piero No.10')).toBe('Del Piero');
    expect(extractPlayerNameFromTitle('Man Utd Away Shirt Del Piero Number 10')).toBe('Del Piero');
    expect(extractPlayerNameFromTitle('Man Utd Away Shirt Del Piero Squad Number 10')).toBe('Del Piero');
  });

  it('finds the name before a marked number anywhere in the title, not just at the very end', () => {
    expect(extractPlayerNameFromTitle('Rooney #10 Man Utd Away Shirt Size L')).toBe('Rooney');
  });

  it('returns null for a marked number with no real name before it, rather than a leftover club-suffix word', () => {
    // "Utd" isn't a player name - it's what's left of the team mention
    // immediately before the marker when there's no actual player name
    // in the title at all (a blank/number-only shirt).
    expect(extractPlayerNameFromTitle('Man Utd Away Shirt #7')).toBeNull();
  });

  it('does not mistake a marketplace trust badge ("No.1 seller") for a player name', () => {
    expect(extractPlayerNameFromTitle('No.1 seller! Man Utd Away Shirt')).toBeNull();
  });

  it('strips "Track"/"Pants" the same way as "Shirt"/"Top", not just as part of the surname', () => {
    // Real title from a live listing: player name was surviving as "Best
    // Track Pants" instead of just "Best" on this training-wear tribute
    // item, since "Track"/"Pants" weren't in the noise-word list yet.
    expect(
      extractPlayerNameFromTitle(
        '2024-25 Manchester United adidas Originals x George Best Track Pants #7 *BNIB* IV7536',
      ),
    ).toBe('Best');
  });

  it('does not read "Goalkeeper"/"GK" or a colour word right before a shirt number as if it were a player name', () => {
    // Real titles, found while auditing every real Type value against
    // live listings: "1988-90 England Goalkeeper Shirt #1 M" was
    // surviving as player "Goalkeeper", and "2000-01 Everton Goalkeeper
    // Shirt White #1 M" as "Goalkeeper White" (then, once "Goalkeeper"
    // alone was excluded, as bare "White") - neither title has a real
    // back-printed surname anywhere in it: "#1" is this retailer's own
    // convention for an unqualified goalkeeper shirt's number, and
    // "White" describes the shirt's colour, not a person. This function
    // has no team context of its own: for the 3-word England title, what
    // survives once "Goalkeeper"/"Shirt" are excluded is the bare team
    // name itself ("England"), within the tail match's own 3-word cap -
    // buildKickioProfile (tested separately below) is what reduces that
    // further to null, via normalizePlayerName's own team-context
    // stripping. The 4-word Everton title falls outside that same 3-word
    // cap once "Everton" is counted, so "Goalkeeper Shirt White" is all
    // that's captured, and excluding all three of those noise words
    // empties the candidate straight to null here already.
    expect(extractPlayerNameFromTitle('1988-90 England Goalkeeper Shirt #1 M')).toBe('England');
    expect(extractPlayerNameFromTitle('2000-01 Everton Goalkeeper Shirt White #1 M')).toBeNull();
  });

  it('reads a name written AFTER a marked number, not just before it - confirmed as casualfootballshirts.co.uk\'s own convention', () => {
    // Real title from a live listing: "before" finds nothing usable
    // (the word right before "#9" is the manufacturer, excluded - see the
    // next test), so this falls through to check after the marker instead.
    expect(extractPlayerNameFromTitle('2022/23 Real Madrid Home Football Shirt (S) Adidas #9 Benzema')).toBe(
      'Benzema',
    );
  });

  it('still prefers a name before the marker when one is genuinely there, even though after-marker reading now exists', () => {
    expect(extractPlayerNameFromTitle('Man Utd Away Shirt Cristiano Ronaldo #7 Adidas')).toBe('Cristiano Ronaldo');
  });

  it('does not read a manufacturer sitting right before a marked number as the player name', () => {
    // Real bug: "Adidas" sat immediately before "#9" with nothing else
    // between them, so the existing before-marker match read it as if it
    // WERE the player name (returning "Adidas" outright) before this
    // function ever got a chance to look after the marker instead.
    expect(extractPlayerNameFromTitle('2022/23 Real Madrid Home Shirt Adidas #9')).toBeNull();
  });

  it('does not read a trailing bare size code ("M", "XL", "3XL") after the marker as a player name', () => {
    // Real title shape: "#1 M" is a goalkeeper's unqualified shirt number
    // followed by this retailer's own trailing size letter, not a name.
    expect(extractPlayerNameFromTitle('Man Utd Away Shirt #1 M')).toBeNull();
    expect(extractPlayerNameFromTitle('Man Utd Away Shirt #1 XL')).toBeNull();
    expect(extractPlayerNameFromTitle('Man Utd Away Shirt #1 3XL')).toBeNull();
  });

  it('does not let after-marker reading walk into unrelated following text', () => {
    // The 2-word cap (tighter than the 3-word before-marker cap) matters
    // here: real product descriptions continue past a player's name into
    // "Teammates: Including ..." - this must never absorb "Teammates" too.
    // Manufacturer right before the marker (as on the real listing) so
    // "before" finds nothing and this actually exercises after-marker
    // reading, not the before-marker path.
    expect(
      extractPlayerNameFromTitle('Real Madrid Home Shirt Adidas #9 Karim Benzema Teammates Modric'),
    ).toBe('Karim Benzema');
  });

  it('reads a bare trailing name even with a " - Site Name" subtitle after it', () => {
    expect(extractPlayerNameFromTitle('Man Utd Away Shirt Beckham 7 - Some Retailer')).toBe('Beckham');
  });

  it('reads a bare "Number Name" (reverse order) only when the hostname confirms footballfinery.co.uk', () => {
    // Real listing title (subtitle-stripped): "PSG Home Shirt Nike 10
    // Ibrahimovic" - no "#" marker, number before the name.
    expect(extractPlayerNameFromTitle('PSG Home Shirt Nike 10 Ibrahimovic', 'footballfinery.co.uk')).toBe(
      'Ibrahimovic',
    );
    expect(extractPlayerNameFromTitle('PSG Home Shirt Nike 10 Ibrahimovic')).toBeNull();
  });
});

describe('normalizePlayerName', () => {
  it('title-cases an all-caps name, the normal case for a shirt back print copied verbatim', () => {
    expect(normalizePlayerName('Man Utd', 'BECKHAM')).toBe('Beckham');
    expect(normalizePlayerName(null, 'CRISTIANO RONALDO')).toBe('Cristiano Ronaldo');
  });

  it('leaves already mixed-case input untouched rather than re-casing it', () => {
    expect(normalizePlayerName(null, 'van Dijk')).toBe('van Dijk');
    expect(normalizePlayerName(null, 'McTominay')).toBe('McTominay');
  });

  it('still strips a leading team-name mention before applying case normalization', () => {
    expect(normalizePlayerName('Manchester United', 'MANCHESTER UNITED BECKHAM')).toBe('Beckham');
  });

  it('returns null rather than a leftover team-name fragment when the candidate is entirely team tokens', () => {
    // Regression: the team-token strip used to stop as soon as one word
    // was left, even if that one word was ALSO a team token - so a
    // captured "Man Utd" (no real player name at all) resolved to the
    // leftover "Utd" instead of correctly being recognized as no name.
    expect(normalizePlayerName('Man Utd', 'Man Utd')).toBeNull();
    expect(normalizePlayerName('Man Utd', 'Utd')).toBeNull();
  });
});

describe('extractSizeFromTitle', () => {
  it('normalises common size notations', () => {
    expect(extractSizeFromTitle('Size L')).toBe('L');
    expect(extractSizeFromTitle('(XL)')).toBe('XL');
    expect(extractSizeFromTitle('Large')).toBe('L');
  });

  it('maps a youth/kids size to Kickio\'s age-band format, not a letter size', () => {
    // Confirmed directly by Kickio: youth sizing is age-band only ("we
    // only work in years (age)") - this used to return "Youth L" etc,
    // a format Kickio's size field doesn't actually accept at all.
    expect(extractSizeFromTitle('Youth L')).toBe('11-12 Years');
    expect(extractSizeFromTitle('Boys Medium')).toBe('9-10 Years');
    expect(extractSizeFromTitle('Junior XL')).toBe('13-14 Years');
    expect(extractSizeFromTitle('Kids S')).toBe('7-8 Years');
    expect(extractSizeFromTitle('Youth XS')).toBe('5-6 Years');
    expect(extractSizeFromTitle('Youth XXL')).toBe('15-16 Years');
  });

  it('uses "3XL" for the triple-large adult size, not "XXXL"', () => {
    // Confirmed directly by Kickio: the canonical allowed-values list
    // (6XL, 5XL, 4XL, 3XL, XXL, XL, L, M, S, XS) is the correct one - the
    // guide's own "Recognised source notations" table disagreed with its
    // own allowed-values list on this exact point before this was checked.
    expect(extractSizeFromTitle('Size XXXL')).toBe('3XL');
    expect(extractSizeFromTitle('Size 3XL')).toBe('3XL');
    expect(extractSizeFromTitle('(XXXL)')).toBe('3XL');
    expect(extractSizeFromTitle('XXXL')).toBe('3XL');
  });

  it('extends adult sizing up to 6XL', () => {
    expect(extractSizeFromTitle('Size 4XL')).toBe('4XL');
    expect(extractSizeFromTitle('Size 5XL')).toBe('5XL');
    expect(extractSizeFromTitle('Size 6XL')).toBe('6XL');
  });

  it('maps a bare "XXS" to the 9-10 Years age band - Kickio has no adult XXS at all', () => {
    // Confirmed directly by Kickio: "if its an adult XXS it's 9-10 yrs
    // (kids)" - a listing using "XXS" as if it were an adult size is
    // really describing a 9-10 year old's fit, not a smaller adult cut.
    expect(extractSizeFromTitle('Size XXS')).toBe('9-10 Years');
    expect(extractSizeFromTitle('(XXS)')).toBe('9-10 Years');
    expect(extractSizeFromTitle('XXS')).toBe('9-10 Years');
  });

  it('recognises a bare single-letter size (S/M/L) right after this retailer\'s own condition marker', () => {
    // Real listing that was mapping no size at all: "2022-23 England Nike
    // Away Shirt *w/tags* M" - every check above requires a label,
    // brackets, a spelled-out word, or (the unconditional bare check) a
    // 2+ character code, so a bare "M" with none of those fell through to
    // null.
    expect(extractSizeFromTitle('2022-23 England Nike Away Shirt *w/tags* M')).toBe('M');
    // Same shape, size followed by this retailer's own retro/SKU code.
    expect(extractSizeFromTitle('2022-23 Tottenham Nike Player Issue Third Shirt *w/tags* M Retro DN')).toBe('M');
    expect(extractSizeFromTitle('2016-17 England Nike Away Shirt *w/tags* XL Retro 72')).toBe('XL');
  });

  it('does not mistake this retailer\'s "L/S" (long-sleeve) marker for a size L', () => {
    // Real listing with no size in the title at all: "2025-26 Manchester
    // City Puma Home Shirt L/S *w/tags* 78" - "L/S" sits BEFORE the
    // condition marker, and "78" (this retailer's own stock code) sits
    // after it but isn't one of the known size tokens, so this correctly
    // finds no size rather than misreading "L/S" as "L".
    expect(extractSizeFromTitle('2025-26 Manchester City Puma Home Shirt L/S *w/tags* 78')).toBeNull();
  });

  it('recognises a bare single-letter size as the very last word of the title, with no condition marker', () => {
    expect(extractSizeFromTitle('2013-14 Leeds Macron Home Shirt S')).toBe('S');
    expect(extractSizeFromTitle('2013-14 Leeds Macron Home Shirt L')).toBe('L');
  });
});

describe('extractSizeFromVariant', () => {
  it('normalises a Shopify-style variant segment the same way as the title parser', () => {
    expect(extractSizeFromVariant('L / Red')).toBe('L');
    expect(extractSizeFromVariant('XXXL / Blue')).toBe('3XL');
    expect(extractSizeFromVariant('XXS / Red')).toBe('9-10 Years');
  });
});

describe('gradeConditionText', () => {
  it('grades a numeric rating', () => {
    expect(gradeConditionText('8/10 condition')).toBe('Very Good');
  });

  it('grades a half-point rating correctly, not just the digit after the decimal point', () => {
    // Real bug: "8.5/10" used to match on just the ".5", landing on "5/10"
    // (Fair) instead of the correct "Very Good" - confirmed live on
    // casualfootballshirts.co.uk, which grades much of its catalog this way.
    expect(gradeConditionText('Condition: 8.5/10')).toBe('Very Good');
    expect(gradeConditionText('6.5/10')).toBe('Good');
    expect(gradeConditionText('4.5/10')).toBe('Fair');
    expect(gradeConditionText('9.9/10')).toBe('Very Good');
    expect(gradeConditionText('10.0/10')).toBe('Mint');
  });

  it('recognises condition shorthand', () => {
    expect(gradeConditionText('BNWT')).toBe('Brand New (With Tags)');
    expect(gradeConditionText('new without tags')).toBe('Mint');
    expect(gradeConditionText('VGC')).toBe('Very Good');
  });

  it('returns null when nothing matches', () => {
    expect(gradeConditionText('a lovely shirt')).toBeNull();
  });

  it('recognises a bare "Good" embedded in a longer description', () => {
    expect(gradeConditionText('Arsenal Track Jacket Size XL Good')).toBe('Good');
  });

  it("maps onto Kickio's full 6-tier ladder, including the Fair tier", () => {
    // Confirmed against kickio-shirt-mapping-guide.md (Kickio's own
    // canonical spec, Part 2): the ladder has six tiers, not five - "fair"/
    // "acceptable"/Vinted's "Satisfactory"-equivalent labels/a 4-5/10
    // rating all map to Fair, distinctly harsher than Good but distinctly
    // better than Needs Attention (which is reserved for "well used",
    // "worn", "poor condition", etc.). This function used to collapse all
    // of these into Needs Attention, a harsher grade than any of them
    // actually mean.
    expect(gradeConditionText('Fair condition, some wear')).toBe('Fair');
    expect(gradeConditionText('Acceptable condition')).toBe('Fair');
    expect(gradeConditionText('Satisfactory')).toBe('Fair');
    expect(gradeConditionText('5/10 condition')).toBe('Fair');
    expect(gradeConditionText('4/10 condition')).toBe('Fair');
    expect(gradeConditionText('3/10 condition')).toBe('Needs Attention');
    expect(gradeConditionText('Well used, some fading')).toBe('Needs Attention');
  });

  it('lets a retailer-specific override outrank the generic ladder', () => {
    RETAILER_CONDITION_OVERRIDES['test-retailer.example.com'] = [
      [/\bgrade a\b/i, 'Mint'],
      [/\bgrade b\b/i, 'Good'],
    ];
    try {
      expect(gradeConditionText('Grade A - as new', 'test-retailer.example.com')).toBe('Mint');
      expect(gradeConditionText('Grade B', 'test-retailer.example.com')).toBe('Good');
      // No override for this host - falls through to the generic ladder.
      expect(gradeConditionText('Grade A', 'other-retailer.example.com')).toBeNull();
    } finally {
      delete RETAILER_CONDITION_OVERRIDES['test-retailer.example.com'];
    }
  });
});

describe('vintagefootballshirts.com condition mapping', () => {
  const host = 'vintagefootballshirts.com';

  it('maps every confirmed VFS condition facet to the right Kickio grade', () => {
    expect(gradeConditionText('BNIB', host)).toBe('Brand New (With Tags)');
    expect(gradeConditionText('w/tags', host)).toBe('Brand New (With Tags)');
    expect(gradeConditionText('Mint', host)).toBe('Mint');
    expect(gradeConditionText('As New', host)).toBe('Mint');
    expect(gradeConditionText('Excellent', host)).toBe('Very Good');
    expect(gradeConditionText('Very good', host)).toBe('Very Good');
    expect(gradeConditionText('Very Good', host)).toBe('Very Good');
    expect(gradeConditionText('Good', host)).toBe('Good');
  });

  it("checks 'Very Good' before the bare 'Good' it would otherwise also match", () => {
    expect(gradeConditionText('Condition: Very Good', host)).toBe('Very Good');
  });

  it('applies via the "www." host too, since buildKickioProfile strips it before lookup', () => {
    const profile = buildKickioProfile({
      url: 'https://www.vintagefootballshirts.com/products/1983-85-aston-villa-home-shirt-m-3314',
      title: '1983-85 Aston Villa Home Shirt M',
      extracted: { team: 'Aston Villa', condition: 'Excellent' },
    });
    expect(profile.listing.condition).toBe('Very Good');
  });
});

describe('extractLabeledCondition', () => {
  it('pulls out just the text after "Condition:", up to the next period', () => {
    expect(extractLabeledCondition('Condition:  Excellent.  Near mint. Dimensions: ...')).toBe('Excellent');
    expect(extractLabeledCondition('Condition:  V.Good.  Shirt material in excellent condition...')).toBe('V.Good');
    expect(extractLabeledCondition('Condition:  BNWT (Brand New With Tags).  Dimensions: ...')).toBe(
      'BNWT (Brand New With Tags)',
    );
  });

  it('returns null when there is no labeled "Condition:" segment at all', () => {
    expect(extractLabeledCondition('A fantastic jersey, ideal for a collection of your own.')).toBeNull();
  });
});

describe('footballfinery.co.uk condition mapping', () => {
  const host = 'footballfinery.co.uk';

  it('maps every confirmed footballfinery.co.uk condition label to the right Kickio grade', () => {
    expect(gradeConditionText('Excellent', host)).toBe('Very Good');
    expect(gradeConditionText('V.Good', host)).toBe('Very Good');
    expect(gradeConditionText('BNWT (Brand New With Tags)', host)).toBe('Brand New (With Tags)');
  });

  it(
    "grades the retailer's own stated 'Condition:' label, not elaboration text elsewhere in the " +
      'description that would otherwise outrank it under the generic ladder',
    () => {
      // Real listing: stated condition is "Excellent" (-> Very Good), but
      // the elaboration separately says "Near mint" - scanning the whole
      // description for condition words would match "Near mint" first
      // (checked earlier in gradeConditionText's generic ladder) and
      // silently misgrade this as Mint instead.
      const profile = buildKickioProfile({
        url: 'https://www.footballfinery.co.uk/products/2016-17-toulouse-home-football-shirt-m-joma',
        title: '2016/17 Toulouse Home Football Shirt (M) Joma',
        description: 'Condition:  Excellent.  Near mint. Dimensions:  Pit-to-Pit= 50cm / Collar-to-Hem= 72cm.',
      });
      expect(profile.listing.condition).toBe('Very Good');
    },
  );

  it('grades every other confirmed real listing correctly too', () => {
    const psg = buildKickioProfile({
      url: 'https://www.footballfinery.co.uk/products/1997-98-psg-away-football-shirt-m-nike',
      title: '1997/98 PSG Away Football Shirt (M) Nike',
      description: 'Condition:  Excellent.  Sponsor, logo and club crest in excellent condition.',
    });
    expect(psg.listing.condition).toBe('Very Good');

    const lyonnais = buildKickioProfile({
      url: 'https://www.footballfinery.co.uk/products/2011-12-olympique-lyonnais-home-football-shirt-m',
      title: '2011/12 Olympique Lyonnais Home Football Shirt (M) Adidas',
      description:
        'Condition:  V.Good.  Shirt material in excellent condition, as are the heat pressed sponsor and ' +
        'embroidered club crest and manufacturer logo.',
    });
    expect(lyonnais.listing.condition).toBe('Very Good');

    const spurs = buildKickioProfile({
      url: 'https://www.footballfinery.co.uk/products/2019-20-tottenham-hotspur-away-shirt-m-nike-18-lo-celso',
      title: '2019-20 Tottenham Hotspur Away Shirt (M) Nike #18 Lo Celso',
      description: 'Condition:  BNWT (Brand New With Tags).  Dimensions:  Pit-to-Pit= 48cm / Collar-to-Hem= 69cm.',
    });
    expect(spurs.listing.condition).toBe('Brand New (With Tags)');
  });

  it('falls back to the generic title/haystack scan when the description has no labeled segment', () => {
    const profile = buildKickioProfile({
      url: 'https://www.footballfinery.co.uk/products/example',
      title: 'Arsenal Home Shirt BNWT',
      description: 'No labeled condition field here.',
    });
    expect(profile.listing.condition).toBe('Brand New (With Tags)');
  });
});

describe('footballfinery.co.uk player name/number fix', () => {
  it('recovers team/player/number/season from a real listing whose title uses no "#" marker at all', () => {
    // Real listing: "2015 16 PSG Home Football Shirt M Nike 10
    // Ibrahimovic – Football Finery" - no "#" anywhere, number BEFORE
    // the name (not the already-supported "Name Number" order), and a
    // " – Football Finery" subtitle after it that previously defeated
    // every end-anchored bare pattern entirely. Before this fix: team
    // guessed as "16 PSG M 10 Ibrahimovic", player/number both null.
    const profile = buildKickioProfile({
      url: 'https://www.footballfinery.co.uk/products/2015-16-psg-home-football-shirt-m-nike-10-ibrahimovic',
      title: '2015 16 PSG Home Football Shirt M Nike 10 Ibrahimovic – Football Finery',
      description:
        "Information:  Official Nike PSG home football shirt from the 2015/16 season. A fantastic vintage " +
        "jersey, with Zlatan's name and number proudly displayed on the back. Condition:  Excellent.",
    });
    expect(profile.identity.team).toBe('PSG');
    expect(profile.identity.player).toBe('Ibrahimovic');
    expect(profile.identity.number).toBe('10');
    expect(profile.identity.season).toBe('2015-16');
  });

  it('recovers a second real listing the same way', () => {
    const profile = buildKickioProfile({
      url: 'https://www.footballfinery.co.uk/products/2017-18-psg-home-football-shirt-m-nike-9-cavani',
      title: '2017 18 PSG Home Football Shirt M Nike 9 Cavani – Football Finery',
      description:
        'Information: Official Nike PSG Home Football Shirt from 2017/18. The reverse of the shirt boasts ' +
        'the nameset of Edinson Cavani. Condition: Excellent.',
    });
    expect(profile.identity.team).toBe('PSG');
    expect(profile.identity.player).toBe('Cavani');
    expect(profile.identity.number).toBe('9');
    expect(profile.identity.season).toBe('2017-18');
  });

  it('recovers team/player/number from a real listing whose player tag uses a "#"-marked bare initial', () => {
    // Real listing: "...Nike #11 P. Coutinho" - unlike the two listings
    // above, this one DOES use a "#" marker, but "P." (a bare initial,
    // no lowercase letters) wasn't recognised as part of the player name
    // by guessTeamFromTitle's own #-marked stripping, leaving the team
    // guess as "Brazil P. Coutinho" - which then, via
    // normalizePlayerName's own team-token stripping, wiped the
    // separately (correctly) extracted player name "P. Coutinho" down to
    // null too, even though extractPlayerNameFromTitle itself got it
    // right all along.
    const profile = buildKickioProfile({
      url: 'https://www.footballfinery.co.uk/products/2016-17-brazil-home-football-shirt-m-nike-11-p-coutinho',
      title: '2016/17 Brazil Home Football Shirt (M) Nike #11 P. Coutinho – Football Finery',
      description: 'Condition: Needs Attention. Some wear to the badge.',
      kickioTeams: [{ name: 'Brazil', slug: 'brazil', country: 'Brazil' }],
    });
    expect(profile.identity.team).toBe('Brazil');
    expect(profile.identity.team_kickio_match).toBe('Brazil');
    expect(profile.identity.player).toBe('P. Coutinho');
    expect(profile.identity.number).toBe('11');
    expect(profile.identity.season).toBe('2016-17');
  });
});

describe('retailerHostname', () => {
  it('extracts a lowercase hostname with "www." stripped', () => {
    expect(retailerHostname('https://www.VintageFootballShirts.com/products/x')).toBe(
      'vintagefootballshirts.com',
    );
    expect(retailerHostname('https://preview-test.example.com/shirt/1')).toBe('preview-test.example.com');
  });

  it('returns null for missing or unparseable input', () => {
    expect(retailerHostname(null)).toBeNull();
    expect(retailerHostname(undefined)).toBeNull();
    expect(retailerHostname('not a url')).toBeNull();
  });
});

describe('detectColours', () => {
  it('finds the main two distinct colours in order of appearance', () => {
    const found = detectColours('Arsenal Home Shirt Red White 2020-21');
    expect(found.map((c) => c.canonical)).toEqual(['Red', 'White']);
  });

  it('prefers a longer specific phrase over its bare form', () => {
    const found = detectColours('Chelsea Sky Blue Away Shirt');
    expect(found[0]).toEqual({ raw: 'sky blue', canonical: 'Blue (Sky)' });
  });

  it('does not repeat the same colour twice', () => {
    const found = detectColours('Red shirt, red trim, White sleeves');
    expect(found.map((c) => c.canonical)).toEqual(['Red', 'White']);
  });

  it('stops at the requested max even when more colours are mentioned', () => {
    const found = detectColours('Red White Blue Shirt', 2);
    expect(found).toHaveLength(2);
  });

  it('surfaces an unmapped colour as unmapped rather than dropping it silently', () => {
    const found = detectColours('Teal and Turquoise Shirt');
    expect(found[0]).toEqual({ raw: 'teal', canonical: null });
  });
});

describe('detectStockStatus', () => {
  it('treats a quantity of 0 as out of stock regardless of text', () => {
    expect(detectStockStatus('Add to cart', 0)).toBe('Out of Stock');
  });

  it('treats a positive quantity as in stock', () => {
    expect(detectStockStatus(null, 3)).toBe('In Stock');
  });

  it('recognises "sold out" / "out of stock" text', () => {
    expect(detectStockStatus('SOLD OUT')).toBe('Out of Stock');
    expect(detectStockStatus('Currently out of stock')).toBe('Out of Stock');
  });

  it('recognises "in stock" / add-to-cart text', () => {
    expect(detectStockStatus('In Stock - ships today')).toBe('In Stock');
    expect(detectStockStatus('Add to Basket')).toBe('In Stock');
  });

  it('prefers "sold out" over a lingering add-to-cart button', () => {
    expect(detectStockStatus('Add to Cart (Sold Out)')).toBe('Out of Stock');
  });

  it('returns null when there is no text to check at all', () => {
    expect(detectStockStatus(null)).toBeNull();
    expect(detectStockStatus('')).toBeNull();
  });

  it('returns "Unknown" rather than guessing when there is text but no signal in it', () => {
    expect(detectStockStatus('A lovely vintage shirt')).toBe('Unknown');
  });

  it('recognises a bare "SOLD" or "Reserved" marketplace marker', () => {
    expect(detectStockStatus('Arsenal Home Shirt M - SOLD')).toBe('Out of Stock');
    expect(detectStockStatus('Reserved for John')).toBe('Out of Stock');
  });

  it('recognises "X left/remaining/in stock/available" counts, either way', () => {
    expect(detectStockStatus('Only 1 left')).toBe('In Stock');
    expect(detectStockStatus('3 in stock')).toBe('In Stock');
    expect(detectStockStatus('2 remaining')).toBe('In Stock');
    expect(detectStockStatus('0 available')).toBe('Out of Stock');
  });

  it('recognises "last one" style urgency phrasing as in stock', () => {
    expect(detectStockStatus('Last one! Buy now')).toBe('In Stock');
    expect(detectStockStatus('Only one left in this size')).toBe('In Stock');
  });

  it('recognises schema.org Offer.availability values, URL or bare token', () => {
    expect(detectStockStatus('https://schema.org/OutOfStock')).toBe('Out of Stock');
    expect(detectStockStatus('https://schema.org/InStock')).toBe('In Stock');
    expect(detectStockStatus('OutOfStock')).toBe('Out of Stock');
    expect(detectStockStatus('InStock')).toBe('In Stock');
  });

  it('recognises further common phrasing (no longer available, reserved, ended)', () => {
    expect(detectStockStatus('This listing has ended')).toBe('Out of Stock');
    expect(detectStockStatus('No longer available')).toBe('Out of Stock');
    expect(detectStockStatus('Still available - message to buy')).toBe('In Stock');
  });

  it('ignores a stray bare "sold" in the wide text when a narrower bareWordText is supplied, but still trusts a real phrase there', () => {
    // Real bug: "2021-22 Liverpool Nike Away Shirt *w/tags* XXXL" is a
    // genuinely purchasable listing (live "Add to Bag"/Apple Pay checkout
    // on the page) that this codebase reported "Out of Stock" for. Root
    // cause: the page had no structured product/availability data (see
    // buildKickioProfile's own review reason for this exact listing:
    // "no explicit price field or structured product data was found"),
    // so stock detection fell back to scanning the full page markdown,
    // and this retailer's own sitewide boilerplate (a "4,231 shirts sold
    // this month" trust badge) contains the bare word "sold" - the same
    // contamination this codebase already found and fixed for
    // shirt_type/issue/specialEdition on this exact retailer.
    const bareWordOnlyInWideText = 'Customers also bought: 2022-23 Everton Shirt. 4,231 shirts sold this month.';
    expect(
      detectStockStatus(bareWordOnlyInWideText, null, '2021-22 Liverpool Nike Away Shirt *w/tags* XXXL'),
    ).toBe('Unknown');
    // A real bare "SOLD" stamp actually IN the narrower bareWordText must still work.
    expect(detectStockStatus(bareWordOnlyInWideText, null, 'Man Utd Away Shirt SOLD')).toBe('Out of Stock');

    // A genuine "Sold Out" PHRASE (not just the bare word) is a real,
    // page-body signal recheckWorker's own sale detection relies on for
    // retailers with no title marker - it's deliberately NOT narrowed the
    // same way as the bare-word tier, so it must still be read from the
    // full wide text regardless of what bareWordText says.
    expect(detectStockStatus('£25 Sold out', null, '1998 France Home Shirt')).toBe('Out of Stock');

    // A numeric count is likewise still read from the full wide text -
    // unaffected by this fix, since count detection was never the risky part.
    expect(detectStockStatus('Only 2 left in stock', null, 'Chelsea Home Shirt')).toBe('In Stock');
  });

  it('uses phraseText, not the wide text, for schema tokens and full out-of-stock/in-stock phrases when supplied', () => {
    // Real bug: 2 more genuinely purchasable listings ("2012-13 Tottenham
    // Under Armour Away Shirt", "2020-21 Scotland adidas Home Shirt")
    // reported "Out of Stock" AFTER the bare-word-only fix above had
    // already shipped - meaning the false-positive signal on at least one
    // of these was a full PHRASE (not just the bare word), which that
    // fix's narrowing never touched. buildKickioProfile now builds
    // phraseText as a window of text around the listing's own price (see
    // its own comment) instead of the full page - simulated here as a
    // "sold out" phrase sitting far from the price/buy-button text a real
    // per-product signal would actually be near.
    const wideWithDistantPhrase =
      'Customers also bought: 2022-23 Everton Shirt (sold out this morning). ' +
      '£60.00 Add to Bag Buy with Apple Pay';
    const nearPriceWindow = '£60.00 Add to Bag Buy with Apple Pay';
    expect(
      detectStockStatus(wideWithDistantPhrase, null, 'Scotland Home Shirt', nearPriceWindow),
    ).toBe('In Stock');

    // A genuine "Sold Out" actually WITHIN phraseText (i.e. really is
    // close to this product's own price) must still be trusted.
    const nearPricePhraseSoldOut = '£60.00 Sold Out';
    expect(
      detectStockStatus(wideWithDistantPhrase, null, 'Scotland Home Shirt', nearPricePhraseSoldOut),
    ).toBe('Out of Stock');

    // Omitting phraseText falls back to the full wide text, same as
    // before this parameter existed (backwards compatible with every
    // other call site/test that doesn't pass a 4th argument).
    expect(detectStockStatus('£25 Sold out')).toBe('Out of Stock');
  });

  it('reads a "sold out" right next to a size word as describing that one variant, not the whole product', () => {
    // Real bug: "Nike TM Swoosh Fleece Hoodie *w/tags*" is a live,
    // purchasable page (real "Add to Bag"/Apple Pay checkout) - this
    // codebase STILL reported "Out of Stock" even after the price-window
    // fix above had shipped and had actually gone live for this exact
    // crawl (confirmed via Railway deploy/crawl timestamps). Checked the
    // real page's full visible text (description, reviews, "you may also
    // like") and none of it mentions stock/sold/unavailable anywhere -
    // ruling out sitewide boilerplate, the cause of every earlier case
    // this session. The one real signal on the page: its "Large" size
    // swatch was greyed out (disabled) while "Medium" stayed selectable -
    // a Shopify theme almost always pairs a disabled variant swatch with
    // a hidden "Sold out" accessibility label right next to it, which
    // would land inside the price-window text without being visible in a
    // screenshot. That's a per-SIZE signal, not a per-PRODUCT one.
    const nearSizeSoldOut = 'Size Medium Large Sold out Add to Bag Buy with Apple Pay';
    expect(detectStockStatus(nearSizeSoldOut, null, nearSizeSoldOut, nearSizeSoldOut)).toBe('In Stock');

    // A genuine whole-product "Sold Out"/"out of stock" with no size word
    // anywhere nearby must still be trusted, in both the bare-word and
    // phrase tiers.
    expect(detectStockStatus('Reserved for another buyer', null, 'Reserved for another buyer')).toBe(
      'Out of Stock',
    );
    expect(detectStockStatus('£30 Sold Out', null, null, '£30 Sold Out')).toBe('Out of Stock');
  });

  it('does not read this retailer\'s own "Unit price / Unavailable" boilerplate as a real stock signal', () => {
    // The actual root cause behind nearly every VFS false "Out of Stock"
    // this session, found by temporarily logging the real text behind one
    // straight from production (not guessed): this retailer's theme has a
    // "Unit price" line under the price (the per-kg/per-item price-
    // breakdown feature many Shopify themes ship) that reads "Unit price
    // / **Unavailable**" as its own placeholder on literally every
    // product that doesn't have unit pricing configured - confirmed
    // present, in that exact position, on every single one of 400+ real
    // listings pulled from a live crawl, with zero connection to the
    // product's real availability (many were confirmed purchasable with
    // a live "Add to Bag" button on the same real page). It sits right
    // next to the price, so it always fell inside the price-window
    // phraseText already narrows to, and OUT_OF_STOCK_PHRASES' bare
    // "unavailable" alternative was matching it every time.
    const realPageText =
      '2003-05 Portsmouth Home Shirt XL\n\nDHL Express Delivery Available\n\n£103.00\n\n' +
      'Unit price /\n\n**Unavailable**\n\nBy Pompey Sport\n\nTeam\n\n Portsmouth\n\n' +
      'Condition\n\n Mint\n\nSize\n\n XL\n\nADD TO BAG Buy with Apple Pay';
    expect(detectStockStatus(realPageText, null, 'Portsmouth Home Shirt', realPageText)).toBe('In Stock');

    // A genuine "unavailable" NOT part of this exact "Unit price /"
    // boilerplate must still be trusted as a real signal.
    expect(detectStockStatus('£50 This item is currently unavailable', null, null, '£50 This item is currently unavailable')).toBe(
      'Out of Stock',
    );
  });

  it('finds a real stock phrase sitting alone on its own line, wherever on the page it actually is - not just near the price', () => {
    // Real listing captured via a temporary production diagnostic after
    // the Unit-price fix shipped: "2019-20 Arsenal adidas Originals
    // '91-93 Away Shirt *BNIB*" was still resolving to "Unknown" even
    // though it's genuinely sold out on the real site. Its actual, live
    // stock status turned out to sit in a Shopify sticky/mobile quick-buy
    // summary widget near the very end of the page - nowhere close to
    // the price, so it fell outside PRICE_PROXIMITY_WINDOW entirely, and
    // "Sold out" here (a distinct UI element's own text, isolated by
    // blank lines) is exactly the shape the full-text standalone-line
    // fallback is for.
    const realHaystackTail =
      "[View details](/products/arsenal-adidas-originals-1991-1993-away-shirt-bnib)\n\n" +
      "2019-20 Arsenal adidas Originals '91-93 Away Shirt \\*BNIB\\*\n\n" +
      'Arsenal / BNIB / Small – [Change](#product-info)\n\nSold out\n\n' +
      '[Trustpilot](https://www.trustpilot.com/review/vintagefootballshirts.com)';
    const priceText = '£30.00'; // nowhere near "Sold out" in the real page
    const fullText = `${priceText}\n\n${'x'.repeat(600)}\n\n${realHaystackTail}`;
    expect(detectStockStatus(fullText, null, null, priceText)).toBe('Out of Stock');

    // The same shape, but genuinely available - "Add to Bag" alone on
    // its own line, far past the price.
    const availableTail = 'Arsenal / BNIB / Small – [Change](#product-info)\n\nAdd to Bag\n\nBuy with Apple Pay';
    const fullAvailableText = `${priceText}\n\n${'x'.repeat(600)}\n\n${availableTail}`;
    expect(detectStockStatus(fullAvailableText, null, null, priceText)).toBe('In Stock');
  });
});

describe('buildKickioProfile', () => {
  it('maps a full worked example (Man Utd 2012-13 away shirt) matching the guide', () => {
    const profile = buildKickioProfile({
      url: 'https://www.ebay.co.uk/itm/123456789',
      marketplace: 'ebay',
      title: 'Manchester United 2012-13 Away Shirt Rooney #10 Nike Size L Very Good',
      images: ['https://i.ebayimg.com/images/g/abc/s-l1600.jpg'],
      price: 44.99,
      currency: 'GBP',
      extracted: { team: 'Manchester United' },
    });

    expect(profile.category).toBe('Football Shirts');
    expect(profile.identity.team).toBe('Manchester United');
    expect(profile.identity.season).toBe('2012-13');
    expect(profile.identity.shirt_type).toBe('Away');
    expect(profile.identity.gender).toBe('Mens');
    expect(profile.identity.issue).toBe('Standard Retail Version');
    expect(profile.identity.special_edition).toBe('Not A Special Edition');
    expect(profile.identity.sleeves).toBe('Short-Sleeved');
    expect(profile.identity.signed).toBe('Not Signed');
    expect(profile.identity.player).toBe('Rooney');
    expect(profile.identity.number).toBe('10');
    expect(profile.listing.condition).toBe('Very Good');
    expect(profile.listing.size).toBe('L');
    expect(profile.listing.manufacturer).toBe('Nike');
    expect(profile.confidence.team).toBe('certain');
    expect(profile.confidence.season).toBe('certain');
    expect(profile.needs_review).toBe(false);
  });

  it("passes the listing's own description straight through from extracted.description, distinct from the input.description haystack field", () => {
    // input.description is the whole page's markdown, used only as search
    // text for player/team matching (see buildKickioProfile's own local
    // `description`/`haystack`) - listing.description on the OUTPUT profile
    // is a different thing entirely: the clean product copy scrapeCore.ts
    // already resolved (site selector > schema.org Product.description >
    // meta/og:description) and merged into extracted.description.
    const profile = buildKickioProfile({
      url: 'https://www.cultkits.com/products/dc-united-200809-home-shirt-s-adidas',
      title: '2008/09 DC United Home Shirt (S) Adidas',
      description: 'Some unrelated full-page markdown text used only for matching.',
      extracted: { description: "Shop this club's classic 2008/09 home shirt." },
    });
    expect(profile.listing.description).toBe("Shop this club's classic 2008/09 home shirt.");
  });

  it('leaves listing.description null when nothing was extracted for it', () => {
    const profile = buildKickioProfile({
      url: 'https://www.cultkits.com/products/x',
      title: '2008/09 DC United Home Shirt (S) Adidas',
    });
    expect(profile.listing.description).toBeNull();
  });

  it('maps a real training-top and pre-match-shirt listing to their own Type values end to end, with no leftover "no dedicated Type value" review reason', () => {
    // Real titles: "2024-25 Rangers Castore 1/4 Zip Training Top *BNIB*
    // TM7125-033" and "2025-26 Celtic adidas Pre-Match Shirt *BNIB*
    // JN4956" - Kickio's live Type variants list now has "Training" and
    // "Pre-Match" (see detectShirtType's own comment), so these should
    // resolve to a certain, non-null shirt_type the same as any other
    // qualifier, not the old null + "no dedicated Type value" review flag.
    const training = buildKickioProfile({
      url: 'https://www.vintagefootballshirts.com/products/x',
      title: '2024-25 Rangers Castore 1/4 Zip Training Top *BNIB* TM7125-033',
    });
    expect(training.identity.shirt_type).toBe('Training');
    expect(training.confidence.shirt_type).toBe('certain');
    expect(training.review_reason).not.toContain('no dedicated Type value');

    const preMatch = buildKickioProfile({
      url: 'https://www.vintagefootballshirts.com/products/x',
      title: '2025-26 Celtic adidas Pre-Match Shirt *BNIB* JN4956',
    });
    expect(preMatch.identity.shirt_type).toBe('Pre-Match');
    expect(preMatch.confidence.shirt_type).toBe('certain');
    expect(preMatch.review_reason).not.toContain('no dedicated Type value');
  });

  it('does not report a genuinely purchasable listing as Out of Stock because of unrelated sitewide "sold" boilerplate', () => {
    // Real bug/listing: "2021-22 Liverpool Nike Away Shirt *w/tags*
    // XXXL" - a live, purchasable page (real "Add to Bag"/Apple Pay
    // checkout) with no structured product/availability data (reproduced
    // here via the same review reason the real listing had: no `price`
    // and no `extracted.availability`), so stock detection fell back to
    // scanning the full page markdown/description and picked up the bare
    // word "sold" from unrelated boilerplate elsewhere on the page.
    const profile = buildKickioProfile({
      url: 'https://www.vintagefootballshirts.com/products/2021-22-liverpool-nike-away-shirt-xxxl',
      title: '2021-22 Liverpool Nike Away Shirt *w/tags* XXXL',
      description:
        'Home Shop by Player New In Sale Free UK Delivery over £75 ' +
        'Customers also bought: 2022-23 Everton Shirt. ' +
        '4,231 shirts sold this month. Add to Bag Buy with Apple Pay ' +
        'Trustpilot 4.7 stars 697 reviews',
    });
    // "Add to Bag" is a real IN_STOCK_PHRASES match, read from the full
    // description text same as before (unaffected by this fix, since only
    // the riskier bare-word tier was narrowed) - so once the bare "sold"
    // false positive stops overriding it, this correctly resolves to
    // "In Stock", not just "anything other than Out of Stock".
    expect(profile.listing.stock_status).toBe('In Stock');
  });

  it('does not report a genuinely purchasable listing as Out of Stock because of a "sold"-flavoured PHRASE far from its own price', () => {
    // Real bug: "2020-21 Scotland adidas Home Shirt *w/tags* XXXL" - a
    // live, purchasable page ("Add to Bag"/Apple Pay checkout, 20% off
    // clearance price £60.00 was £75.00) that this codebase STILL
    // reported "Out of Stock" for even after the bare-word-only fix
    // above had shipped, meaning the false positive here was a full
    // phrase (e.g. "X sold this month"/"sold out" somewhere in an
    // unrelated trust badge or recommended-item card), not just the bare
    // word - which that earlier, narrower fix never touched. Reproduced
    // here with the phrase sitting up near the page's own nav (far from
    // the price/buy-button block that's actually about THIS product),
    // the same layout shape this retailer's real pages have.
    const profile = buildKickioProfile({
      url: 'https://www.vintagefootballshirts.com/collections/european-national-teams/products/2020-21-scotland-adidas-home-shirt',
      title: '2020-21 Scotland adidas Home Shirt *w/tags* XXXL',
      description:
        'Club Teams National Teams Clearance Boots Training Brands VFS Studio New In ' +
        '4,231 shirts sold this month best sellers trending now customers also viewed ' +
        '£60.00 £75.00 Pay in 3 interest-free instalments of £20.00 with shop ' +
        'Next Day Express Delivery Available By adidas Team Scotland Condition w/tags Size XXXL ' +
        'ADD TO BAG Buy with Apple Pay More payment options',
    });
    expect(profile.listing.stock_status).toBe('In Stock');
    expect(profile.listing.price).toBe(60);
  });

  it('does not report a genuinely purchasable listing as Out of Stock because of a disabled SIZE swatch, not the product itself', () => {
    // Real bug: "Nike TM Swoosh Fleece Hoodie *w/tags*" (VFS Studio
    // clearance) - a live, purchasable page (real "Add to Bag"/Apple Pay
    // checkout, £30.00 was £60.00) still reported "Out of Stock" even
    // though nothing readable anywhere on the real page (description,
    // reviews, "you may also like") mentions stock/sold at all - the only
    // real signal was its "Large" size option being greyed out/disabled
    // while "Medium" stayed selectable. Reproduced here with a
    // screen-reader-style "Sold out" label sitting right next to the
    // size selector, the same spot it would occupy in the real scraped
    // text even though it's never visible in a screenshot.
    const profile = buildKickioProfile({
      url: 'https://www.vintagefootballshirts.com/collections/vfs-studio-clearance-sportswear/products/nike-tm-swoosh-fleece-hoodie-w-tags',
      title: 'Nike TM Swoosh Fleece Hoodie *w/tags* DR8921-100',
      description:
        'Home VFS Studio Nike TM Swoosh Fleece Hoodie *w/tags* Previous Next ' +
        '50% off £30.00 £60.00 Pay in 3 interest-free instalments for orders over £50.00 with shop ' +
        'Next Day Express Delivery Available By Nike ' +
        'Condition w/tags Size Medium Large Sold out ' +
        'ADD TO BAG Buy with Apple Pay More payment options ' +
        'See our 701 reviews on Trustpilot SKU: NIKETM089R-M DR8921-100',
    });
    expect(profile.listing.stock_status).toBe('In Stock');
    expect(profile.listing.price).toBe(30);
  });

  it('does not report a genuinely purchasable listing as Out of Stock because of this retailer\'s own "Unit price / Unavailable" boilerplate', () => {
    // Real, root-caused bug behind nearly every VFS false "Out of Stock"
    // this session (see detectStockStatus's own test for the full
    // explanation): every product page on this retailer has a "Unit
    // price / **Unavailable**" placeholder line under the price,
    // completely unrelated to real availability, that OUT_OF_STOCK_PHRASES'
    // bare "unavailable" alternative was matching every time. Reproduced
    // here with the real text captured directly from a live crawl via
    // Railway logs (a genuinely purchasable Portsmouth shirt listing).
    const profile = buildKickioProfile({
      url: 'https://www.vintagefootballshirts.com/collections/new-in/products/2003-05-portsmouth-home-shirt-xl',
      title: '2003-05 Portsmouth Home Shirt XL',
      description:
        '2003-05 Portsmouth Home Shirt XL | Vintage Football Shirts\n\n' +
        '# 2003-05 Portsmouth Home Shirt XL\n\nDHL Express Delivery Available\n\n£103.00\n\n' +
        'Unit price /\n\n**Unavailable**\n\nBy Pompey Sport\n\nTeam\n\n Portsmouth\n\n' +
        'Condition\n\n Mint\n\nSize\n\n XL\n\nADD TO BAG Buy with Apple Pay',
    });
    expect(profile.listing.stock_status).toBe('In Stock');
    expect(profile.listing.price).toBe(103);
  });

  it('sets team_kickio_match when a live Kickio team list is supplied and the resolved team matches', () => {
    const kickioTeams = [{ name: 'Manchester United', slug: 'manchester-united' }];

    const matched = buildKickioProfile({
      url: 'https://www.ebay.co.uk/itm/1',
      title: 'Manchester United 2012-13 Away Shirt',
      extracted: { team: 'Manchester United' },
      kickioTeams,
    });
    expect(matched.identity.team).toBe('Manchester United');
    expect(matched.identity.team_kickio_match).toBe('Manchester United');

    const unmatched = buildKickioProfile({
      url: 'https://www.ebay.co.uk/itm/2',
      title: 'Some Obscure Non-League Club 2012-13 Away Shirt',
      extracted: { team: 'Some Obscure Non-League Club' },
      kickioTeams,
    });
    expect(unmatched.identity.team_kickio_match).toBeNull();
  });

  it('leaves team_kickio_match null when no Kickio team list was supplied at all', () => {
    // Same as before this feature existed - a deployment without
    // KICKIO_SUPABASE_URL configured shouldn't flag every item as
    // unmatched just because matching was never attempted.
    const profile = buildKickioProfile({
      url: 'https://www.ebay.co.uk/itm/1',
      title: 'Manchester United 2012-13 Away Shirt',
      extracted: { team: 'Manchester United' },
    });
    expect(profile.identity.team_kickio_match).toBeNull();
  });

  it('reads a player name and number from a Vinted-style title - all-caps back print, no "#"', () => {
    // The two things wrong with this exact shape before this fix: the
    // bare "Name Number" tail (no "#") was never checked for a name at
    // all, and even if it had been, "BECKHAM" would have surfaced as
    // shouted text instead of the normal way a person writes a name.
    const profile = buildKickioProfile({
      url: 'https://www.vinted.co.uk/items/1-man-utd-away-shirt-beckham-7',
      title: 'Man Utd Away Shirt Size L BECKHAM 7',
      extracted: { team: 'Manchester United' },
    });
    expect(profile.identity.player).toBe('Beckham');
    expect(profile.identity.number).toBe('7');
  });

  it('strips a leaked team name from the player field when an explicit/corrected team field doesn\'t textually match the title\'s own wording (real Cult Kits typo)', () => {
    // Real listing: title has a genuine seller typo ("Machester" missing
    // an "n"), but the page's own structured data supplies the correctly
    // spelled team via `extracted.team`. normalizePlayerName's first pass
    // strips leading TEAM-token matches against that corrected spelling,
    // which never matches the title's own "Machester" - previously
    // leaving the whole "Machester United" stuck to the player name
    // instead of stripping it, surfacing "Machester United Berbatov"
    // instead of just "Berbatov".
    const profile = buildKickioProfile({
      url: 'https://www.cultkits.com/products/2009-2010-machester-united-berbatov-9-home-shirt-s-nike',
      title: '2009/2010 Machester United Berbatov #9 Home Shirt (S) Nike',
      extracted: { team: 'Manchester United' },
    });
    expect(profile.identity.team).toBe('Manchester United');
    expect(profile.identity.player).toBe('Berbatov');
    expect(profile.identity.number).toBe('9');
  });

  it('falls back to the description for player name/number when the title alone has nothing', () => {
    // Same "title first, then widen only on a miss" strategy already
    // used for season parsing - a player name/number is almost always in
    // the title when it's anywhere at all, so the description (the
    // page's own markdown, not a clean product description) is only
    // ever consulted once the title has genuinely come up empty.
    const profile = buildKickioProfile({
      url: 'https://www.vinted.co.uk/items/1-man-utd-away-shirt',
      title: 'Man Utd Away Shirt Size L',
      description: 'Great shirt! Rooney #10 printed on the back. No flaws.',
      extracted: { team: 'Manchester United' },
    });
    expect(profile.identity.player).toBe('Rooney');
    expect(profile.identity.number).toBe('10');
  });

  it('maps a jacket example with the jacket-shaped identity (no shirt_type/issue/sleeves/player/number)', () => {
    const profile = buildKickioProfile({
      url: 'https://www.vinted.co.uk/items/987654321',
      marketplace: 'vinted',
      title: 'Arsenal 2020-21 Blue Adidas Track Jacket Size XL Good',
      images: ['https://images1.vinted.net/t/abc.jpg'],
      price: 65,
      currency: 'GBP',
      extracted: { team: 'Arsenal', category: 'Jackets/Coats', jacketStyle: 'Track Jacket' },
    });

    expect(profile.category).toBe('Jackets/Coats');
    expect(profile.identity.shirt_type).toBeNull();
    expect(profile.identity.issue).toBeNull();
    expect(profile.identity.sleeves).toBeNull();
    expect(profile.identity.player).toBeNull();
    expect(profile.identity.number).toBeNull();
    expect(profile.identity.season).toBe('2020-21');
    expect(profile.listing.colour).toBe('Blue');
    expect(profile.custom_attributes['jacket-style']).toBe('Track Jacket');
    expect(profile.confidence['custom_attributes.jacket-style']).toBe('certain');
  });

  it('infers Jackets/Coats and Hoodies/Sweat Tops categories from the title when no explicit category field is configured', () => {
    // Real titles from live listings: these were previously always
    // defaulting to "Football Shirts" with no category field configured on
    // the site, even though the title itself plainly says otherwise -
    // confirmed by "Wrexham Macron Anthem Heritage Jacket" and "Manchester
    // United adidas Essentials 1/4 Zip Sweatshirt" surviving with a bare
    // team name once the garment-type words were correctly stripped from
    // it, meaning the category signal was there in the title all along.
    const jacket = buildKickioProfile({
      url: 'https://www.vintagefootballshirts.com/products/wrexham-anthem-heritage-jacket',
      title: '2026-27 Wrexham Macron Anthem Heritage Jacket',
    });
    expect(jacket.category).toBe('Jackets/Coats');
    expect(jacket.identity.shirt_type).toBeNull();

    const sweatshirt = buildKickioProfile({
      url: 'https://www.vintagefootballshirts.com/products/man-utd-essentials-sweatshirt',
      title: '2024-25 Manchester United adidas Essentials 1/4 Zip Sweatshirt',
    });
    expect(sweatshirt.category).toBe('Hoodies/Sweat Tops');
  });

  it('leaves category as Football Shirts for an ordinary shirt title', () => {
    const profile = buildKickioProfile({
      url: 'https://www.vintagefootballshirts.com/products/arsenal-home-shirt',
      title: '2020-21 Arsenal Adidas Home Shirt',
    });
    expect(profile.category).toBe('Football Shirts');
  });

  it('infers the Shorts category from the title too', () => {
    // Confirmed the same gap existed for Shorts as for Jackets/Hoodies:
    // "Arsenal Adidas Home Shorts" was defaulting to Football Shirts and
    // also picking up shirt_type "Home" as if it were an actual shirt
    // title, since nothing distinguished a shorts listing from a shirt
    // one. shirt_type is now also left null here, same as for a jacket -
    // queried Kickio's own live feature_category_links table directly and
    // confirmed the "type" product_feature is linked ONLY to the Football
    // Shirts category (Kickio's real Shorts category only carries
    // manufacturer/colour/signed - no type, no size, no season, nothing
    // else), so a guessed "Home"/"Away"/"Third" would never even have
    // anywhere to go on a real Shorts listing there.
    const shorts = buildKickioProfile({
      url: 'https://www.vintagefootballshirts.com/products/arsenal-home-shorts',
      title: '2024-25 Arsenal Adidas Home Shorts',
    });
    expect(shorts.category).toBe('Shorts');
    expect(shorts.identity.shirt_type).toBeNull();

    // Guards the new match against "Short-Sleeved"/"Short Sleeve" -
    // singular "Short", not "Shorts" - being mistaken for a shorts
    // listing.
    const shortSleeved = buildKickioProfile({
      url: 'https://www.vintagefootballshirts.com/products/arsenal-short-sleeved-shirt',
      title: '2024-25 Arsenal Adidas Home Short-Sleeved Shirt',
    });
    expect(shortSleeved.category).toBe('Football Shirts');
  });

  it('infers Socks, Scarves, Boots and Other (tracksuit bottoms/pants) categories too, all with shirt_type left null', () => {
    // Same gap as Jackets/Hoodies/Shorts above, for the rest of Kickio's
    // real, live category list (queried directly from its `categories`
    // table - this codebase's own LIVE_CATEGORIES constant matches it
    // exactly) that detectCategoryFromTitle simply had no branch for yet.
    // Real titles: "2016-17 Crystal Palace Macron Away Socks", "PSV
    // 'Martin Glas' Scarf", "adidas X Speedportal.1 FG Football Boots
    // *BNIB* GW84428", "2024-25 Hull City Kappa Walkout Tracksuit Bottoms
    // *BNIB* 37216IW". Also confirmed directly against Kickio's own live
    // feature_category_links table that the "type" product_feature is
    // linked ONLY to the Football Shirts category - none of these has
    // anywhere for a guessed Home/Away/Third to go, so shirt_type must
    // stay null for every one of them, not just for a jacket.
    const socks = buildKickioProfile({
      url: 'https://www.vintagefootballshirts.com/products/x',
      title: '2016-17 Crystal Palace Macron Away Socks',
    });
    expect(socks.category).toBe('Socks');
    expect(socks.identity.shirt_type).toBeNull();

    const scarf = buildKickioProfile({
      url: 'https://www.vintagefootballshirts.com/products/x',
      title: "PSV 'Martin Glas' Scarf",
    });
    expect(scarf.category).toBe('Scarves');
    expect(scarf.identity.shirt_type).toBeNull();

    const boots = buildKickioProfile({
      url: 'https://www.vintagefootballshirts.com/products/x',
      title: 'adidas X Speedportal.1 FG Football Boots *BNIB* GW84428',
    });
    expect(boots.category).toBe('Boots');
    expect(boots.identity.shirt_type).toBeNull();

    const bottoms = buildKickioProfile({
      url: 'https://www.vintagefootballshirts.com/products/x',
      title: '2024-25 Hull City Kappa Walkout Tracksuit Bottoms *BNIB* 37216IW',
    });
    expect(bottoms.category).toBe('Other');
    expect(bottoms.identity.shirt_type).toBeNull();
  });

  it('infers the "Polo Shirts & T-shirts" category from the title, with shirt_type left null too', () => {
    // Same gap as every other non-shirt category above, for the newest
    // addition to Kickio's live category list (added after this file's
    // categories were first built) - without this branch these were
    // silently sent to Kickio as real football shirts, bogus Home/Away
    // shirt_type and all. Real listing: "Arsenal Graphic Tee" (already a
    // trusted title elsewhere in this file, for the team-guess strip).
    const tee = buildKickioProfile({
      url: 'https://www.vintagefootballshirts.com/products/x',
      title: 'Arsenal Graphic Tee',
    });
    expect(tee.category).toBe('Polo Shirts & T-shirts');
    expect(tee.identity.shirt_type).toBeNull();

    const polo = buildKickioProfile({
      url: 'https://www.vintagefootballshirts.com/products/x',
      title: 'England Nike Polo Shirt',
    });
    expect(polo.category).toBe('Polo Shirts & T-shirts');
    expect(polo.identity.shirt_type).toBeNull();

    // A real match shirt is never mistaken for a tee - "T[- ]?Shirts?"
    // requires a standalone "T" fused/hyphenated/spaced directly in front
    // of "Shirt", which an ordinary "... Home Shirt" title never has.
    const realShirt = buildKickioProfile({
      url: 'https://www.vintagefootballshirts.com/products/x',
      title: '2022-23 Manchester United adidas Home Shirt',
    });
    expect(realShirt.category).toBe('Football Shirts');
    expect(realShirt.identity.shirt_type).toBe('Home');
  });

  it('maps a shirt spanning two seasons (real example: "1998-00 Nigeria Home Shirt L")', () => {
    const profile = buildKickioProfile({
      url: 'https://www.vintagefootballshirts.com/products/1998-00-nigeria-home-shirt-l',
      title: '1998-00 Nigeria Home Shirt L',
      extracted: { team: 'Nigeria' },
    });
    expect(profile.identity.season).toBe('1998-99');
    expect(profile.identity.extra_seasons).toEqual(['1999-00']);
  });

  it('finds the season in the title even when the page markdown\'s own boilerplate looks like a conflicting one', () => {
    // Real bug, from a real Vinted item: the description passed in here is
    // the actual page's own boilerplate legal footer (present on every
    // Vinted item page). Its two legislation citation URLs -
    // ".../regulation/29)" preceded by "2013" and "/3134", and
    // ".../2015/15/contents/enacted" - each look like a "YYYY-YY" season
    // range to the same regex used on titles, and normalize to two
    // DIFFERENT base seasons ("2013-14" and "2015-16"). Scanning the whole
    // haystack in one pass treated that as a genuine multi-season
    // conflict and bailed to blank, even though the title's own "22/23"
    // was completely unambiguous on its own.
    const description = `Arsenal Pink Third Shirt 22/23 Small · Very good
Consumer Contracts (Information, Cancellation and Additional Charges) Regulations 2013 (section 29(1) of the Consumer Contracts (Information, Cancellation and Additional Charges) Regulations 2013)
right to reject (section 20 of the Consumer Rights Act) does not apply, see https://www.legislation.gov.uk/uksi/2013/3134/regulation/29
Consumer Rights Act 2015, see https://www.legislation.gov.uk/ukpga/2015/15/contents/enacted`;
    const profile = buildKickioProfile({
      url: 'https://www.vinted.co.uk/items/10033708688-arsenal-pink-third-shirt-2223-small',
      title: 'Arsenal Pink Third Shirt 22/23 Small | Vinted',
      description,
      extracted: null,
    });
    expect(profile.identity.season).toBe('2022-23');
    expect(profile.confidence.season).toBe('certain');
  });

  it('detects the main two colours from free text when no explicit colour field is given', () => {
    const profile = buildKickioProfile({
      url: 'https://example.com/item/colours',
      title: 'Arsenal 2020-21 Red White Home Shirt',
      extracted: { team: 'Arsenal' },
    });
    expect(profile.listing.colour).toBe('Red');
    expect(profile.listing.colour_secondary).toBe('White');
  });

  it('splits an explicit comma/slash-separated colour field into the two mapped colours', () => {
    const profile = buildKickioProfile({
      url: 'https://example.com/item/colours-2',
      title: 'Arsenal 2020-21 Home Shirt',
      extracted: { team: 'Arsenal', colour: 'Red/White' },
    });
    expect(profile.listing.colour).toBe('Red');
    expect(profile.listing.colour_secondary).toBe('White');
  });

  it("uses a retailer's own condition wording (from the item's URL) over the generic ladder", () => {
    RETAILER_CONDITION_OVERRIDES['grading-retailer.example.com'] = [[/\bgrade a\b/i, 'Mint']];
    try {
      const profile = buildKickioProfile({
        url: 'https://grading-retailer.example.com/products/arsenal-home',
        title: 'Arsenal 2020-21 Home Shirt',
        extracted: { team: 'Arsenal', condition: 'Grade A' },
      });
      expect(profile.listing.condition).toBe('Mint');
    } finally {
      delete RETAILER_CONDITION_OVERRIDES['grading-retailer.example.com'];
    }
  });

  it('reports stock status from a quantity of 0, an explicit field, or page text - never guessed', () => {
    const outOfStockByQuantity = buildKickioProfile({
      url: 'https://example.com/item/stock-1',
      title: 'Arsenal 2020-21 Home Shirt',
      extracted: { team: 'Arsenal' },
      quantity: 0,
    });
    expect(outOfStockByQuantity.listing.stock_status).toBe('Out of Stock');

    const outOfStockByField = buildKickioProfile({
      url: 'https://example.com/item/stock-2',
      title: 'Arsenal 2020-21 Home Shirt',
      extracted: { team: 'Arsenal', availability: 'Out of stock' },
    });
    expect(outOfStockByField.listing.stock_status).toBe('Out of Stock');

    const inStock = buildKickioProfile({
      url: 'https://example.com/item/stock-3',
      title: 'Arsenal 2020-21 Home Shirt - In Stock',
      extracted: { team: 'Arsenal' },
    });
    expect(inStock.listing.stock_status).toBe('In Stock');

    const unknown = buildKickioProfile({
      url: 'https://example.com/item/stock-4',
      title: 'Arsenal 2020-21 Home Shirt',
      extracted: { team: 'Arsenal' },
    });
    expect(unknown.listing.stock_status).toBe('Unknown');

    const noContent = buildKickioProfile({
      url: 'https://example.com/item/stock-5',
      extracted: { team: 'Arsenal' },
    });
    expect(noContent.listing.stock_status).toBeNull();
  });

  it('never invents a team - flags for review instead of guessing when nothing is recoverable', () => {
    const profile = buildKickioProfile({
      url: 'https://example.com/item/1',
      title: '2020-21 Home Shirt Size L',
    });
    expect(profile.identity.team).toBeNull();
    expect(profile.needs_review).toBe(true);
    expect(profile.review_reason).toMatch(/team/);
  });

  it('leaves an unmapped colour blank and flags it, rather than guessing the nearest colour', () => {
    const profile = buildKickioProfile({
      url: 'https://example.com/item/2',
      title: 'Some Team 2020-21 Home Shirt',
      extracted: { team: 'Some Team', colour: 'Turquoise' },
    });
    expect(profile.listing.colour).toBeNull();
    expect(profile.needs_review).toBe(true);
    expect(profile.review_reason).toMatch(/colour/);
  });

  it('passes an unrecognised manufacturer through unchanged rather than forcing "Other"', () => {
    const profile = buildKickioProfile({
      url: 'https://example.com/item/3',
      title: 'Some Team 2020-21 Home Shirt',
      extracted: { team: 'Some Team', manufacturer: 'Totally Unknown Brand' },
    });
    expect(profile.listing.manufacturer).toBe('Totally Unknown Brand');
  });

  describe('GBP price conversion', () => {
    it('converts a USD price to GBP using the configured rate, keeping the original for reference', () => {
      const profile = buildKickioProfile({
        url: 'https://example.com/item/usd-1',
        title: 'Some Team 2020-21 Home Shirt',
        extracted: { team: 'Some Team' },
        price: 59.99,
        currency: 'USD',
        currencyRates: { USD: 0.75 },
      });
      expect(profile.listing.price).toBeCloseTo(44.99, 2);
      expect(profile.listing.currency).toBe('GBP');
      expect(profile.listing.original_price).toBe(59.99);
      expect(profile.listing.original_currency).toBe('USD');
      expect(profile.listing.fx_rate_used).toBe(0.75);
      expect(profile.confidence.price).toBe('inferred');
    });

    it('leaves a price as-scraped, and flags for review, when no rate is configured for its currency', () => {
      const profile = buildKickioProfile({
        url: 'https://example.com/item/cad-1',
        title: 'Some Team 2020-21 Home Shirt',
        extracted: { team: 'Some Team' },
        price: 79.99,
        currency: 'CAD',
        currencyRates: { USD: 0.75 },
      });
      expect(profile.listing.price).toBe(79.99);
      expect(profile.listing.currency).toBe('CAD');
      expect(profile.listing.original_price).toBeNull();
      expect(profile.listing.original_currency).toBeNull();
      expect(profile.listing.fx_rate_used).toBeNull();
      expect(profile.needs_review).toBe(true);
      expect(profile.review_reason).toMatch(/no GBP conversion rate configured for currency "CAD"/);
    });

    it('does nothing when the price is already GBP, even with rates configured', () => {
      const profile = buildKickioProfile({
        url: 'https://example.com/item/gbp-1',
        title: 'Some Team 2020-21 Home Shirt',
        extracted: { team: 'Some Team' },
        price: 44.99,
        currency: 'GBP',
        currencyRates: { USD: 0.75 },
      });
      expect(profile.listing.price).toBe(44.99);
      expect(profile.listing.currency).toBe('GBP');
      expect(profile.listing.original_price).toBeNull();
      expect(profile.listing.original_currency).toBeNull();
      expect(profile.listing.fx_rate_used).toBeNull();
      expect(profile.confidence.price).toBeUndefined();
    });

    it('does nothing when there is no price at all - nothing to convert', () => {
      const profile = buildKickioProfile({
        url: 'https://example.com/item/no-price',
        title: 'Some Team 2020-21 Home Shirt',
        extracted: { team: 'Some Team' },
        currency: 'USD',
        currencyRates: { USD: 0.75 },
      });
      expect(profile.listing.price).toBeNull();
      expect(profile.listing.original_price).toBeNull();
      expect(profile.needs_review).toBe(false);
    });

    it('matches the currency code case-insensitively against the rates map', () => {
      const profile = buildKickioProfile({
        url: 'https://example.com/item/usd-lower',
        title: 'Some Team 2020-21 Home Shirt',
        extracted: { team: 'Some Team' },
        price: 100,
        currency: 'usd',
        currencyRates: { USD: 0.8 },
      });
      expect(profile.listing.price).toBe(80);
      expect(profile.listing.currency).toBe('GBP');
    });
  });

  describe('price text fallback', () => {
    // The motivating case: a JS-rendered marketplace (Vinted) whose price
    // never lands in a JSON-LD block or meta tag, only in the page's own
    // visible text - so this is the last resort, tried only once both an
    // explicit price field and structured product data have come up empty.
    it('reads a £-prefixed price from the description when nothing else provided one', () => {
      const profile = buildKickioProfile({
        url: 'https://vinted.co.uk/items/1',
        title: 'Man City home shirt 2020/21 - Nike, size L',
        description: 'Great condition\n£25.00\nSize: L',
      });
      expect(profile.listing.price).toBe(25);
      expect(profile.listing.currency).toBe('GBP');
      expect(profile.confidence.price).toBe('inferred');
      expect(profile.needs_review).toBe(true);
      expect(profile.review_reason).toMatch(/price read from page text/);
    });

    it('reads a $-prefixed price and a currency-code price', () => {
      expect(
        buildKickioProfile({ url: 'https://example.com/1', description: 'Selling for $30' }).listing.price,
      ).toBe(30);
      expect(
        buildKickioProfile({ url: 'https://example.com/1', description: 'Selling for $30' }).listing.currency,
      ).toBe('USD');
      const eur = buildKickioProfile({ url: 'https://example.com/2', description: '25.00 EUR shipped' });
      expect(eur.listing.price).toBe(25);
      expect(eur.listing.currency).toBe('EUR');
    });

    it('never overrides an explicit price or structured product data with the text fallback', () => {
      const profile = buildKickioProfile({
        url: 'https://example.com/item',
        description: 'Was £50, now £25.00',
        price: 44.99,
        currency: 'GBP',
      });
      expect(profile.listing.price).toBe(44.99);
      expect(profile.confidence.price).toBeUndefined();
    });

    it('leaves price null, without flagging price for review, when no price text is found anywhere', () => {
      const profile = buildKickioProfile({
        url: 'https://example.com/item',
        title: 'Some Team 2020-21 Home Shirt',
        extracted: { team: 'Some Team' },
      });
      expect(profile.listing.price).toBeNull();
      expect(profile.needs_review).toBe(false);
    });
  });
});

describe('buildKickioProfile - keyword fields ignore page boilerplate outside the title', () => {
  // Confirmed in production on vintagefootballshirts.com: getContentHtml()
  // (services/mainContent.ts) only strips literal <nav>/<header>/<footer>
  // tags, and this retailer's Shopify theme - like many - wraps its real
  // nav/footer in plain <div>s instead, so sitewide boilerplate ("Shop by
  // Player", a hidden locale switcher mentioning "cuarta equipación", a
  // newsletter "you have successfully signed up" toast) survives into
  // every page's markdown. type/issue/signed/special_edition/boxed/
  // sleeves/gender each have a "default when nothing found" - Home,
  // Standard Retail Version, Not Signed, etc - so a false match from that
  // boilerplate doesn't just add noise, it silently overrides an
  // otherwise-correct default. Every case below uses a title with no
  // relevant keyword at all, paired with a description standing in for
  // exactly that kind of contaminated haystack, to prove these fields no
  // longer look past the title for them.
  const boilerplateDescription =
    'Shop by Player. Free UK & Europe shipping. Camiseta de la cuarta equipación. ' +
    'You have successfully signed up to our newsletter. Boxing Day sale now on. ' +
    "Women's sizing guide. New arrivals every week.";

  it('does not tag an ordinary replica as Authentic/Player Version from a sitewide "Shop by Player" link', () => {
    const profile = buildKickioProfile({
      url: 'https://www.vintagefootballshirts.com/products/1998-arsenal-nike-home-shirt',
      title: '1998 Arsenal Nike Home Shirt',
      description: boilerplateDescription,
      extracted: { team: 'Arsenal' },
    });
    expect(profile.identity.issue).toBe('Standard Retail Version');
  });

  it('does not misdetect shirt type from unrelated page text (the real Boca Juniors away-shirt repro)', () => {
    const profile = buildKickioProfile({
      url: 'https://www.vintagefootballshirts.com/products/2005-boca-juniors-nike-away-shirt',
      title: '2005 Boca Juniors Nike Away Shirt',
      description: boilerplateDescription,
      extracted: { team: 'Boca Juniors' },
    });
    expect(profile.identity.shirt_type).toBe('Away');
  });

  it('does not mark an item Signed from unrelated newsletter boilerplate ("signed up")', () => {
    const profile = buildKickioProfile({
      url: 'https://www.vintagefootballshirts.com/products/2010-brazil-nike-home-shirt',
      title: '2010 Brazil Nike Home Shirt',
      description: boilerplateDescription,
      extracted: { team: 'Brazil' },
    });
    expect(profile.identity.signed).toBe('Not Signed');
  });

  it('does not tag an item Boxed from unrelated "Boxing Day sale" boilerplate', () => {
    const profile = buildKickioProfile({
      url: 'https://www.vintagefootballshirts.com/products/2015-chelsea-adidas-away-shirt',
      title: '2015 Chelsea Adidas Away Shirt',
      description: boilerplateDescription,
      extracted: { team: 'Chelsea' },
    });
    expect(profile.listing.boxed_edition).toBe('Not A Boxed Edition');
  });

  it('does not tag an item Womens from an unrelated sizing-guide link', () => {
    const profile = buildKickioProfile({
      url: 'https://www.vintagefootballshirts.com/products/2012-germany-adidas-home-shirt',
      title: '2012 Germany Adidas Home Shirt',
      description: boilerplateDescription,
      extracted: { team: 'Germany' },
    });
    expect(profile.identity.gender).toBe('Mens');
  });

  it('still recovers a genuine title-stated signal (Player Issue really is in the title)', () => {
    // The point of scoping to the title isn't "never trust the word
    // player" - it's that the title is reliably about THIS item. This
    // retailer's own titles already say so explicitly when it's true.
    const profile = buildKickioProfile({
      url: 'https://www.vintagefootballshirts.com/products/2023-24-england-nike-player-issue-pre-match-shirt',
      title: '2023-24 England Nike Player Issue Pre-Match Shirt',
      description: boilerplateDescription,
      extracted: { team: 'England' },
    });
    expect(profile.identity.issue).toBe('Authentic/Player Version');
  });
});

describe('vintagefootballshirts.com variant-option condition and size', () => {
  const url =
    'https://www.vintagefootballshirts.com/collections/umbro/products/1998-00-manchester-united-umbro-home-shirt-beckham-7-m-1';
  const title = '1998-00 Manchester United Umbro Home Shirt Beckham #7 M | Vintage Football Shirts';
  // This retailer's sitewide condition filter facets, present in every
  // page's own text - what used to grade every listing Mint/BNWT.
  const facetHaystack = 'Filter Condition Mint w/tags BNIB As New Excellent Very good Good Size S M L XL';

  it('uses the Condition/Size variant options (real example: Fair / Medium)', () => {
    const profile = buildKickioProfile({
      url,
      title,
      description: facetHaystack,
      extracted: { condition: 'Fair', size: 'Medium' },
    });
    expect(profile.listing.condition).toBe('Fair');
    expect(profile.listing.size).toBe('M');
  });

  it('prefers the variant\'s own "Very Good" over facet words elsewhere on the page', () => {
    const profile = buildKickioProfile({
      url,
      title,
      description: facetHaystack,
      extracted: { condition: 'Very Good' },
    });
    expect(profile.listing.condition).toBe('Very Good');
  });

  it('leaves condition null (not Mint) when neither a variant option nor the title states one', () => {
    const profile = buildKickioProfile({ url, title, description: facetHaystack });
    expect(profile.listing.condition).toBeNull();
    expect(profile.needs_review).toBe(true);
    expect(profile.review_reason).toMatch(/condition not found/);
  });

  it('still reads a condition stated in the title itself', () => {
    const profile = buildKickioProfile({
      url,
      title: '2013-14 Leeds Macron Home Shirt *w/tags* M | Vintage Football Shirts',
      description: facetHaystack,
    });
    expect(profile.listing.condition).toBe('Brand New (With Tags)');
  });

  it('still grades the whole page text for other retailers', () => {
    const profile = buildKickioProfile({
      url: 'https://www.example-shirts.com/products/x',
      title: '1998-00 Manchester United Home Shirt',
      description: 'Lovely shirt in good condition',
    });
    expect(profile.listing.condition).toBe('Good');
  });

  it('maps Fair and the misspellings seen on the live store', () => {
    const host = 'vintagefootballshirts.com';
    expect(gradeConditionText('Fair', host)).toBe('Fair');
    for (const v of ['Excelllent', 'Exellent', 'Excelelnt', 'Excellentnt', 'Excellent']) {
      expect(gradeConditionText(v, host)).toBe('Very Good');
    }
    expect(gradeConditionText('Minit', host)).toBe('Mint');
    expect(gradeConditionText('Very good', host)).toBe('Very Good');
    expect(gradeConditionText('As New', host)).toBe('Mint');
    expect(gradeConditionText('BNIB', host)).toBe('Brand New (With Tags)');
    expect(gradeConditionText('w/tags', host)).toBe('Brand New (With Tags)');
  });
});

describe('normalizeSizeOption', () => {
  it('maps Shopify size option values onto Kickio sizes', () => {
    expect(normalizeSizeOption('Small')).toBe('S');
    expect(normalizeSizeOption('Medium')).toBe('M');
    expect(normalizeSizeOption('Large')).toBe('L');
    expect(normalizeSizeOption('XL')).toBe('XL');
    expect(normalizeSizeOption('XXL')).toBe('XXL');
    expect(normalizeSizeOption('XXXL')).toBe('3XL');
    expect(normalizeSizeOption('S')).toBe('S');
    expect(normalizeSizeOption('M')).toBe('M');
    expect(normalizeSizeOption('L')).toBe('L');
  });

  it('maps youth sizes onto Kickio age bands', () => {
    expect(normalizeSizeOption('Youth L')).toBe('11-12 Years');
    expect(normalizeSizeOption('M Boys')).toBe('9-10 Years');
    expect(normalizeSizeOption('9-10 Years')).toBe('9-10 Years');
    expect(normalizeSizeOption('13-14 yrs')).toBe('13-14 Years');
  });

  it('returns null for anything that is not plainly a size', () => {
    expect(normalizeSizeOption('L / Red')).toBeNull();
    expect(normalizeSizeOption('Default Title')).toBeNull();
    expect(normalizeSizeOption('10-11 Years')).toBeNull();
  });

  it('feeds a youth size option through buildKickioProfile', () => {
    const profile = buildKickioProfile({
      url: 'https://www.vintagefootballshirts.com/products/x',
      title: '2004-06 Chelsea Umbro Home Shirt',
      extracted: { size: 'Youth M' },
    });
    expect(profile.listing.size).toBe('9-10 Years');
  });
});

describe('extractSizeFromTitle - trailing size on a VFS-style title', () => {
  it("reads the size behind the page <title>'s own site-name suffix", () => {
    expect(
      extractSizeFromTitle('1998-00 Manchester United Umbro Home Shirt Beckham #7 M | Vintage Football Shirts'),
    ).toBe('M');
    expect(extractSizeFromTitle('2004-06 Chelsea Umbro Home Shirt Lampard #8 XL | Vintage Football Shirts')).toBe('XL');
  });

  it('reads a size after "#number" or the kit word even with a stock code after it', () => {
    expect(extractSizeFromTitle('1998-00 Manchester United Umbro Home Shirt Beckham #7 L 112587')).toBe('L');
    expect(extractSizeFromTitle('2022-23 Celtic adidas Third Shirt M HA8318')).toBe('M');
  });

  it('does not read a bare letter after an arbitrary word once a stock code follows it', () => {
    expect(extractSizeFromTitle('2025-26 Manchester City Puma Home Shirt L/S *w/tags* 78')).toBeNull();
    expect(extractSizeFromTitle('1990 Juventus Home Shirt Roberto Baggio R 12345')).toBeNull();
  });
});
