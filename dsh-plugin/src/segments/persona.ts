import { composeHeadPack } from '../head-pack-compose.js';
import { stripSceneNavigation } from '../head-pack.js';
import { registerHeadPackSegment } from './registry.js';

/**
 * Persona (L3) — the operator's narrative, and nothing else.
 *
 * `cap: 'remainder'` because it is the text a human wrote: every structured
 * segment (core memory, L2 scene index, skills) declares a fixed cap first, and
 * the persona takes what is left.
 *
 * The L3 payload (`/v3/core/read` → `data.content`) ends with its own
 * `## 🗺️ Scene Navigation (Scene Index)` block — 14 `### Path:` sections with
 * heat/update/summary, ~6.2k of the measured 10k chars. That block is NOT the
 * prompt's scene index any more (task-103): `src/segments/l2.ts` renders the
 * index from `/v3/scenario/ls` with summaries under its own budget. Keeping
 * both would list every scene twice and spend the persona's remainder on a
 * duplicate, so the persona drops the trailing block verbatim and keeps the
 * narrative — `stripSceneNavigation` cuts from the heading to EOF and is a
 * no-op when the shape changes (fail open: never lose the narrative).
 *
 * DEFAULT OFF (2026-11-22, headPack.personaLegacy): this segment used to be the
 * persona's only channel, so it shipped unconditionally. Once the v13 card
 * landed (identity at order 1, anchor at the tail) one session carried the
 * persona twice — a ~5.4k narrative in the third person at the very end of the
 * prompt, competing with the card's second-person constraints, and including
 * the generation scaffolding comment. The card is the channel with a budget, a
 * reader note and one binding instant; this one is raw persona.md. It stays
 * registered so the slot keeps its order and a rollback is one config key.
 */
registerHeadPackSegment({
  name: 'persona',
  order: 10,
  cap: 'remainder',
  enabled: (config) => config.headPack.enabled && config.headPack.personaLegacy === true,
  fetch: async ({ client, config, sessionId }) => {
    // sessionId selects the per-session identity (task-117); undefined keeps the
    // configured triple, which is what a mount-time fetch uses.
    const core = await client.readCore(config.headPack.timeoutMs, sessionId?.());
    const narrative = stripSceneNavigation(core?.content ?? '');
    const text = composeHeadPack(narrative, [], {
      // The assembler clamps to the real remainder; this is only the persona's
      // own inner budget (composeHeadPack also owns the truncation marker).
      maxChars: config.headPack.maxChars,
      includeScenarioIndex: false,
    });
    const trimmed = text.trim();
    return trimmed === '' ? null : { text: trimmed, chars: trimmed.length };
  },
});