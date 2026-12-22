// A stand-in for Groq/Gemini that speaks the same OpenAI-compatible protocol, so the whole AI path
// can be exercised before a real API key exists:
//   node scripts/fake-llm.js            (listens on :4010)
//   LLM_BASE_URL=http://127.0.0.1:4010/v1 LLM_API_KEY=local npm start
// It answers from the prompt it is given, so its replies are grounded by construction.
import http from 'node:http';

const port = Number(process.env.FAKE_LLM_PORT ?? 4010);

// Commentary: one line built from the ball's own facts.
function commentary(facts) {
  const score = facts.score ?? '';
  if (facts.wicket) return `Huge moment! ${facts.bowler} removes ${facts.batterOut}. ${score}.`;
  if (facts.extraType === 'wide') return `Down the leg side from ${facts.bowler}, called wide. ${score}.`;
  if (facts.runsOffTheBat === 6) return `${facts.batter} clears the rope off ${facts.bowler}! ${score}.`;
  if (facts.runsOffTheBat === 4) return `Threaded through the field by ${facts.batter}. ${score}.`;
  if (facts.runsOffTheBat === 0) return `${facts.bowler} ties ${facts.batter} down, no run. ${score}.`;
  return `${facts.batter} works ${facts.bowler} away for ${facts.runsOffTheBat}. ${score}.`;
}

// Ask: answers only from the top scorer in the fact sheet, and refuses everything else, which is
// what a well-behaved model should do.
function ask(user) {
  const facts = JSON.parse(user.slice(user.indexOf('{'), user.lastIndexOf('}') + 1));
  const top = facts.topScorerOfMatch;
  if (!top) return JSON.stringify({ answerable: false, subjects: [], answer: '' });
  return JSON.stringify({
    answerable: true,
    subjects: [top.name],
    answer: `${top.name} leads the scoring with ${top.runs} runs off ${top.balls} balls.`,
  });
}

function summary(user) {
  const facts = JSON.parse(user.slice(user.indexOf('{')));
  const top = facts.topScorers[0];
  return JSON.stringify({
    summary: `${facts.battingTeam} finished on ${facts.runs}/${facts.wickets} from ${facts.overs} overs.`,
    highlights: [
      `${top.name} made ${top.runs} from ${top.balls} balls.`,
      `${facts.bestBowler.name} claimed ${facts.bestBowler.wickets} for ${facts.bestBowler.runsConceded}.`,
      `Over ${facts.biggestOver.overNumber} was the most expensive at ${facts.biggestOver.runs}.`,
    ],
  });
}

function reply({ system, user }) {
  if (/moderate the live chat/i.test(system)) {
    // Blocks anything that reads like a personal attack, which the word list alone would miss.
    const mean = /\b(you|ur|u)\b.*\b(suck|useless|pathetic|idiot|loser|trash|quit|nobody likes)\b/i.test(user);
    return JSON.stringify(mean ? { allowed: false, reason: 'personal attack' } : { allowed: true, reason: 'fine' });
  }
  if (/cricket commentator/i.test(system)) return commentary(JSON.parse(user));
  if (/finished cricket innings/i.test(system)) return summary(user);
  return ask(user);
}

http
  .createServer((req, res) => {
    if (!req.url.endsWith('/chat/completions')) {
      res.writeHead(404).end('{}');
      return;
    }
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      let content;
      try {
        const { messages } = JSON.parse(body);
        content = reply({
          system: messages.find((m) => m.role === 'system')?.content ?? '',
          user: messages.find((m) => m.role === 'user')?.content ?? '',
        });
      } catch (err) {
        content = `fake-llm could not answer: ${err.message}`;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content } }] }));
    });
  })
  .listen(port, () => console.log(`fake LLM on :${port} (set LLM_BASE_URL=http://127.0.0.1:${port}/v1)`));
