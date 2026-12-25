import { EmptyState, Skeleton } from '../components/ui.jsx';
import { ballSymbol, ballWords, chaseOf, formatRate, isNotable, oversLabel, runRate, teamName } from '../lib/format.js';
import { useLive } from '../lib/useStore.js';

const kindOf = (b) => (b.wicket ? 'wicket' : b.extraType ? 'extra' : b.batRuns === 6 ? 'six' : b.batRuns === 4 ? 'four' : 'plain');

// What a screen reader hears. It only changes on a wicket, a boundary, an over or an innings break, so
// it is announced at those moments and not every 2.5 seconds. It is derived from the balls during
// render; there is no effect and no extra state.
function announcementFor(balls, match) {
  const b = [...balls].reverse().find(isNotable);
  if (!b) return '';
  const team = teamName(match, b.battingTeam);
  const what = b.inningsEnd ? 'Innings over.' : b.legal && b.ballInOver === 6 && !b.wicket && b.batRuns < 4 ? 'End of the over.' : `${ballWords(b)}.`;
  return `${what} ${team} ${b.scoreRuns} for ${b.scoreWickets} after ${oversLabel(b.legalBalls)} overs.`;
}

function ScoreCard({ match, balls }) {
  const last = balls.at(-1);
  const team = teamName(match, last.battingTeam);
  const chase = chaseOf(last, match.overs);
  const rate = runRate(last.scoreRuns, last.legalBalls);
  return (
    <section className="card score-card" aria-labelledby="score-h">
      <h2 id="score-h" className="sr-only">
        Live score
      </h2>
      <p className="team">
        {team} · {last.innings === 1 ? '1st' : '2nd'} innings
      </p>
      <p className="score-big">
        <span aria-hidden="true">
          {last.scoreRuns}
          <span className="slash">/</span>
          {last.scoreWickets}
        </span>
        <span className="sr-only">
          {last.scoreRuns} for {last.scoreWickets}
        </span>
      </p>
      <p className="score-meta">
        <span>
          {oversLabel(last.legalBalls)} of {match.overs} overs
        </span>
        <span>Run rate {formatRate(rate)}</span>
      </p>
      {chase && (
        <p className="chase">
          Target <strong>{chase.target}</strong>: need <strong>{chase.needed}</strong> from <strong>{chase.ballsLeft}</strong> balls
          {chase.requiredRate !== null && <> (required {formatRate(chase.requiredRate)})</>}
        </p>
      )}
      <dl className="crease">
        <div>
          <dt>Batting</dt>
          <dd>
            {last.batter}, {last.nonStriker}
          </dd>
        </div>
        <div>
          <dt>Bowling</dt>
          <dd>{last.bowler}</dd>
        </div>
      </dl>
    </section>
  );
}

function OverStrip({ balls }) {
  const last = balls.at(-1);
  const inOver = balls.filter((b) => b.cycle === last.cycle && b.innings === last.innings && b.over === last.over);
  // Right after an over ends, show the over that just finished instead of an empty strip.
  return (
    <section className="card" aria-labelledby="over-h">
      <h2 id="over-h">This over</h2>
      <ol className="over-strip">
        {inOver.map((b) => (
          <li key={b.seq} className="dot" data-kind={kindOf(b)} aria-label={ballWords(b)}>
            <span aria-hidden="true">{ballSymbol(b)}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function BallFeed({ balls }) {
  const recent = balls.slice(-25).reverse();
  return (
    <section className="card" aria-labelledby="feed-h">
      <h2 id="feed-h">Ball by ball</h2>
      <ol className="feed">
        {recent.map((b, i) => (
          <li key={b.seq} data-kind={kindOf(b)}>
            <span className="when">
              <span aria-hidden="true">{oversLabel(b.legalBalls)}</span>
              <span className="sr-only">After {oversLabel(b.legalBalls)} overs</span>
            </span>
            <span>
              <span className="result">{ballWords(b)}</span>
              <span className="muted"> · {b.bowler} to {b.batter}</span>
              <br />
              {b.commentary ? (
                <span className="line">{b.commentary}</span>
              ) : i < 2 ? (
                <span className="pending">Commentary on its way…</span>
              ) : null}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

// The demo match loops, so the newest summary can belong to the match that just ended. Say so.
function SummaryCard({ summary, isCurrent }) {
  return (
    <section className="card light on-light summary-card" aria-labelledby="sum-h">
      <h2 id="sum-h">
        <span>
          {isCurrent ? '' : 'Previous match: '}Innings {summary.innings} summary
        </span>
        <span className="tag">{summary.source === 'ai' ? 'AI' : 'Auto'}</span>
      </h2>
      <p>{summary.summary}</p>
      <ul>
        {summary.highlights.map((h) => (
          <li key={h}>{h}</li>
        ))}
      </ul>
    </section>
  );
}

function Scorecard({ match }) {
  const sb = match.scoreboard;
  if (!sb?.batters?.length) return null;
  return (
    <details className="card">
      <summary>Full scorecard</summary>
      <div className="table-wrap">
        <table>
          <caption>Batting</caption>
          <thead>
            <tr>
              <th scope="col">Batter</th>
              <th scope="col" className="num">R</th>
              <th scope="col" className="num">B</th>
              <th scope="col" className="num">4s</th>
              <th scope="col" className="num">6s</th>
            </tr>
          </thead>
          <tbody>
            {sb.batters.map((b) => (
              <tr key={b.name}>
                <th scope="row">
                  {b.name}
                  {b.out && <span className="muted small"> ({b.outKind})</span>}
                </th>
                <td className="num">{b.runs}</td>
                <td className="num">{b.balls}</td>
                <td className="num">{b.fours}</td>
                <td className="num">{b.sixes}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <table>
          <caption>Bowling</caption>
          <thead>
            <tr>
              <th scope="col">Bowler</th>
              <th scope="col" className="num">O</th>
              <th scope="col" className="num">R</th>
              <th scope="col" className="num">W</th>
            </tr>
          </thead>
          <tbody>
            {sb.bowlers.map((b) => (
              <tr key={b.name}>
                <th scope="row">{b.name}</th>
                <td className="num">{b.overs}</td>
                <td className="num">{b.runs}</td>
                <td className="num">{b.wickets}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export function MatchView() {
  const match = useLive((s) => s.match);
  const balls = useLive((s) => s.balls);
  const summaries = useLive((s) => s.summaries);
  if (!match) return <Skeleton lines={4} label="Loading the match" />;
  if (balls.length === 0) {
    return <EmptyState title="Waiting for the first ball">The next delivery will appear here the moment it is bowled.</EmptyState>;
  }
  return (
    <>
      <h1 className="sr-only">Live match</h1>
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcementFor(balls, match)}
      </div>
      <ScoreCard match={match} balls={balls} />
      <OverStrip balls={balls} />
      {summaries[0] && <SummaryCard summary={summaries[0]} isCurrent={summaries[0].cycle === match.cycle} />}
      <BallFeed balls={balls} />
      <Scorecard match={match} />
    </>
  );
}
