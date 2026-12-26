import { describe, expect, it } from 'vitest';
import { feedOf, latestResult, mergePicks, resultText } from '../lib/feed.js';

const match = { teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers', overs: 10 };

// Builds deliveries the way the server numbers them. `tokens`: a number is runs off the bat, 'W' a wicket, 'wd' a wide.
// `legalBalls` counts the legal balls AFTER the delivery, `ballInOver` is the number of the legal ball (or, for a wide,
// the legal balls so far in the over), `over` is the over the delivery belongs to.
function play(tokens, { cycle = 1, innings = 1, startSeq = 1, startLegal = 0, startRuns = 0, startWkts = 0, target = null } = {}) {
  let seq = startSeq;
  let legalBalls = startLegal;
  let runs = startRuns;
  let wkts = startWkts;
  return tokens.map((t) => {
    const wide = t === 'wd';
    const wicket = t === 'W';
    const bat = wide || wicket ? 0 : t;
    const r = wide ? 1 : bat;
    const over = Math.floor(legalBalls / 6);
    if (!wide) legalBalls++;
    runs += r;
    if (wicket) wkts++;
    return {
      seq: seq++, cycle, innings, battingTeam: innings === 1 ? 'a' : 'b', over, legal: !wide,
      ballInOver: wide ? (legalBalls % 6) : legalBalls % 6 || 6,
      batRuns: bat, extras: wide ? 1 : 0, extraType: wide ? 'wide' : null, runs: r, wicket, wicketKind: wicket ? 'bowled' : null,
      playerOut: wicket ? 'Aarav Sharma' : null, scoreRuns: runs, scoreWickets: wkts, legalBalls, target, inningsEnd: false,
    };
  });
}

const chapters = (items) => items.filter((i) => i.kind === 'chapter');
const kinds = (items) => items.map((i) => i.kind);

describe('the feed: newest first, with a chapter above each finished over', () => {
  // Over 0 is runs 1,4,0,0,6,1 = 12, with a wicket in over 1.
  const balls = play([1, 4, 0, 0, 6, 1, 2, 'W', 0]);

  it('lists balls newest first and marks only the newest', () => {
    const items = feedOf(balls, { match });
    const list = items.filter((i) => i.kind === 'ball');
    expect(list.map((i) => i.ball.seq)).toEqual([9, 8, 7, 6, 5, 4, 3, 2, 1]);
    expect(list.map((i) => i.newest)).toEqual([true, ...Array(8).fill(false)]);
  });

  it('draws a chapter for a finished over, directly above that over\'s balls, with its runs, wickets and score', () => {
    const items = feedOf(balls, { match });
    expect(chapters(items)).toHaveLength(1); // over 1 is still being bowled: no chapter yet
    const at = items.findIndex((i) => i.kind === 'chapter');
    expect(items[at]).toMatchObject({ number: 1, runs: 12, wickets: 0, score: '12/0', points: null, right: false });
    expect(items[at + 1].ball.seq).toBe(6); // the over's last ball comes right under its chapter
    expect(items.slice(0, at).every((i) => i.kind === 'ball' && i.ball.over === 1)).toBe(true);
  });

  it('counts wickets in the over and puts the right running score on the chapter', () => {
    const more = play([1, 'W', 'W', 0, 1, 1, 4], { startSeq: 10, startLegal: 6, startRuns: 12 });
    const items = feedOf([...play([1, 4, 0, 0, 6, 1]), ...more], { match });
    const over2 = chapters(items)[0];
    expect(over2).toMatchObject({ number: 2, runs: 3, wickets: 2, score: '15/2' });
  });

  it('does not draw a chapter when the oldest over was cut off by the 80-ball window', () => {
    const cut = balls.slice(2, 6); // starts mid-over 0: its runs would be wrong
    const items = feedOf([...cut, ...play([1, 1, 1, 1, 1, 1], { startSeq: 20, startLegal: 6 })], { match });
    expect(chapters(items).map((c) => c.number)).toEqual([2]);
  });

  it('keeps a wide inside the over it was bowled in, and the over finishes on the sixth LEGAL ball', () => {
    const over = play([1, 'wd', 1, 1, 1, 1, 1]); // 7 deliveries, 6 legal
    const items = feedOf(over, { match });
    expect(chapters(items)).toHaveLength(1);
    expect(chapters(items)[0].runs).toBe(7); // the wide's run counts
    expect(items.filter((i) => i.kind === 'ball')).toHaveLength(7);
  });

  it('an over that ends because the innings ended is a finished over', () => {
    const part = play([1, 1, 1]);
    part[2].inningsEnd = true;
    const items = feedOf(part, { match });
    expect(chapters(items)).toHaveLength(1);
    expect(chapters(items)[0].runs).toBe(3);
  });
});

describe('predictions on a chapter', () => {
  const over0 = play([1, 4, 0, 0, 6, 1]); // 12 runs: range 11+
  const pick = (extra) => ({ cycle: 1, innings: 1, over: 0, bucket: '11+', points: null, ...extra });

  it('uses the server\'s points when they are there', () => {
    const [c] = chapters(feedOf(over0, { match, picks: [pick({ points: 10 })] }));
    expect(c).toMatchObject({ points: 10, right: true });
  });

  it('works the points out itself while the server has not scored the over yet', () => {
    expect(chapters(feedOf(over0, { match, picks: [pick({ bucket: '11+' })] }))[0]).toMatchObject({ points: 10, right: true });
    expect(chapters(feedOf(over0, { match, picks: [pick({ bucket: '6-10' })] }))[0]).toMatchObject({ points: 3, right: false });
    expect(chapters(feedOf(over0, { match, picks: [pick({ bucket: '0-5' })] }))[0]).toMatchObject({ points: null, right: false });
  });

  it('has no points without a pick, and ignores picks for another innings or another match', () => {
    expect(chapters(feedOf(over0, { match }))[0].points).toBeNull();
    expect(chapters(feedOf(over0, { match, picks: [pick({ innings: 2 }), pick({ cycle: 2 })] }))[0].points).toBeNull();
  });
});

describe('innings and matches in one feed', () => {
  it('labels where the second innings began, with the target', () => {
    const first = play([1, 1, 1, 1, 1, 1]);
    const second = play([4, 0], { innings: 2, startSeq: 7, target: 7 });
    const items = feedOf([...first, ...second], { match });
    const label = items.find((i) => i.kind === 'innings');
    expect(label).toMatchObject({ title: 'Innings 2', detail: 'Chennai Chargers batting, target 7' });
    const at = items.indexOf(label);
    expect(items[at - 1].ball.innings).toBe(2); // the label sits under the second innings' first ball...
    expect(items[at + 1].kind).toBe('chapter'); // ...and above the first innings' last chapter
    expect(items[at + 1].number).toBe(1);
  });

  it('calls the start of the next match a new match, and never mixes the overs of two matches', () => {
    const one = play([1, 1, 1, 1, 1, 1], { cycle: 1 });
    const two = play([2, 2, 2, 2, 2, 2], { cycle: 2, startSeq: 7 });
    const items = feedOf([...one, ...two], { match });
    expect(items.find((i) => i.kind === 'innings').title).toBe('New match');
    expect(chapters(items).map((c) => [c.number, c.runs])).toEqual([[1, 12], [1, 6]]); // both are "over 1", kept apart
    expect(new Set(items.map((i) => i.key)).size).toBe(items.length); // every row has its own key
  });

  it('an empty list of balls is an empty feed', () => {
    expect(feedOf([], { match })).toEqual([]);
    expect(kinds(feedOf(play([1]), { match }))).toEqual(['ball']);
  });
});

describe('remembering the fan\'s picks across innings', () => {
  const p = (over, extra = {}) => ({ cycle: 1, innings: 1, over, bucket: '6-10', points: null, ...extra });

  it('keeps picks from an earlier innings after the server stops listing them', () => {
    const first = mergePicks({ token: null, picks: [] }, { token: 't', items: [p(0, { points: 10 }), p(2)] }, 1);
    const second = mergePicks(first, { token: 't', items: [p(1, { innings: 2 })] }, 1);
    expect(second.picks.map((x) => [x.innings, x.over])).toEqual([[1, 0], [1, 2], [2, 1]]);
  });

  it('returns the very same object when nothing changed, so React does no work', () => {
    const first = mergePicks({ token: null, picks: [] }, { token: 't', items: [p(0)] }, 1);
    expect(mergePicks(first, { token: 't', items: [p(0)] }, 1)).toBe(first);
  });

  it('takes the server\'s points when an over gets scored', () => {
    const first = mergePicks({ token: null, picks: [] }, { token: 't', items: [p(0)] }, 1);
    const scored = mergePicks(first, { token: 't', items: [p(0, { points: 3 })] }, 1);
    expect(scored.picks[0].points).toBe(3);
  });

  it('puts a pick that was just locked in (no cycle yet) in the match being played', () => {
    const state = mergePicks({ token: null, picks: [] }, { token: 't', items: [{ innings: 1, over: 4, bucket: '0-5', points: null }] }, 7);
    expect(state.picks[0].cycle).toBe(7);
  });

  it('forgets everything when another fan signs in or the fan signs out', () => {
    const mine = mergePicks({ token: null, picks: [] }, { token: 'a', items: [p(0)] }, 1);
    expect(mergePicks(mine, { token: 'b', items: [] }, 1).picks).toEqual([]);
    expect(mergePicks(mine, { token: null, items: [] }, 1).picks).toEqual([]);
  });
});

describe('the result line on the Predict tab', () => {
  const over0 = play([1, 4, 0, 0, 6, 1]); // over 1 went for 12
  const over1 = play([2, 0, 0, 0, 0, 1], { startSeq: 7, startLegal: 6, startRuns: 12 }); // over 2 went for 3
  const both = [...over0, ...over1];
  const pick = (over, bucket, points = null) => ({ cycle: 1, innings: 1, over, bucket, points });

  it('finds the newest finished over the fan had a pick in', () => {
    const items = feedOf(both, { match, picks: [pick(0, '11+'), pick(1, '0-5')] });
    expect(latestResult(items)).toEqual({ number: 2, runs: 3, bucket: '0-5', points: 10 });
    expect(resultText(latestResult(items))).toBe('Over 2 went for 3. You called 0-5: +10 points.');
  });

  it('skips a finished over with no pick, and says so plainly when the fan got nothing', () => {
    const items = feedOf(both, { match, picks: [pick(0, '0-5')] });
    expect(latestResult(items)).toEqual({ number: 1, runs: 12, bucket: '0-5', points: 0 });
    expect(resultText(latestResult(items))).toBe('Over 1 went for 12. You called 0-5: no points.');
  });

  it('says one range away is worth 3', () => {
    const items = feedOf(over0, { match, picks: [pick(0, '6-10')] });
    expect(resultText(latestResult(items))).toBe('Over 1 went for 12. You called 6-10: +3 points.');
  });

  it('has nothing to say before any pick has been scored', () => {
    expect(latestResult(feedOf(over0, { match, picks: [] }))).toBeNull();
    expect(latestResult(feedOf(play([1, 1]), { match, picks: [pick(0, '0-5')] }))).toBeNull(); // the over is not finished
  });
});
