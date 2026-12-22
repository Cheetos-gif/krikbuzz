# Vendored skills

Seven skills, copied in on 22 Dec 2026 for the web client, the accessibility pass and the docs.
Each directory holds a `SKILL.md` plus the upstream licence. Nothing here is modified from upstream.

| Skill | Used for | Source | Licence |
| --- | --- | --- | --- |
| [frontend-a11y](frontend-a11y/SKILL.md) | M7's "keyboard and screen-reader basics", which is graded | [mirro](https://github.com/upayanmazumder/mirro/tree/main/.agents/skills/frontend-a11y), adapted from ECC | MIT |
| [react-patterns](react-patterns/SKILL.md) | Hooks and components for the live feed, chat and predictions | [mirro](https://github.com/upayanmazumder/mirro/tree/main/.agents/skills/react-patterns), adapted from ECC | MIT |
| [frontend-patterns](frontend-patterns/SKILL.md) | State boundaries between WebSocket data, auth and forms | [mirro](https://github.com/upayanmazumder/mirro/tree/main/.agents/skills/frontend-patterns), adapted from ECC | MIT |
| [frontend-design](frontend-design/SKILL.md) | Visual direction and typography | [anthropics/skills](https://github.com/anthropics/skills/tree/main/skills/frontend-design) | Apache-2.0 |
| [webapp-testing](webapp-testing/SKILL.md) | Browser proof the client works, saved as evidence | [anthropics/skills](https://github.com/anthropics/skills/tree/main/skills/webapp-testing) | Apache-2.0 |
| [architecture-decision-records](architecture-decision-records/SKILL.md) | `docs/DESIGN_DECISIONS.md` | [mirro](https://github.com/upayanmazumder/mirro/tree/main/.agents/skills/architecture-decision-records), adapted from ECC | MIT |
| [asd-ste100](asd-ste100/SKILL.md) | Plain, clear English in the docs and the walkthrough script | [mirro](https://github.com/upayanmazumder/mirro/tree/main/.agents/skills/asd-ste100), from [danyuchn/asd-ste100-skill](https://github.com/danyuchn/asd-ste100-skill) | MIT |

## What does not apply to Krikbuzz

The skills are written for a wider range of projects than this one. Where they disagree with
`CLAUDE.md` or `docs/PLAN.md`, this project's decisions win.

- **No Next.js.** The client is React 19 + Vite, served as static files by the same Express process.
  Ignore App Router, server components, server actions and `next/*` advice.
- **No data-fetching library.** The match state arrives over one WebSocket and a few `fetch` calls.
  TanStack Query, SWR and Redux are more machinery than this needs.
- **No component library.** Hand-written CSS, mobile-first from 360 px.
- **Python helpers.** `webapp-testing` and `asd-ste100` ship Python scripts. They are optional tools,
  not part of the Node server, and nothing in `server/` depends on them.

## Not vendored

`code-review` is a Claude Code plugin, not a skill directory. Install it in a session with
`/plugin install code-review@claude-plugins-official`.
