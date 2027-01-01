/**
 * Story mode API, mounted at /api/game/story by the game router, which has already
 * authenticated the request. Everything acts on the character being played (see
 * core/acting-character). The rules live in core/story.
 */
import { Hono, type Context } from 'hono';
import type { Bindings } from '../bindings';
import type { AuthenticatedUser } from './middleware/auth';
import { actingCharId } from '../core/acting-character';
import { applyResourceRegeneration } from '../core/regen';
import {
  STORY_PARTS, StoryError, chapterLock, chapterXpBudget, chooseSide, energyOf, isMastered, loadStory, missionOpen, needsSide,
  parseBoss, playMission, storyElement, xpPerRun, type StoryChapter, type StoryCharacter, type StoryMission,
} from '../core/story';

type App = { Bindings: Bindings; Variables: { user: AuthenticatedUser } };

const story = new Hono<App>();

story.onError((err, c) => {
  if (err instanceof StoryError) return c.json({ error: err.message }, err.status);
  console.error('story error:', err);
  return c.json({ error: 'Something went wrong.' }, 500);
});

async function storyFor(c: Context<App>) {
  const db = c.env.DB;
  const characterId = await actingCharId(db, c, c.get('user').id);
  if (!characterId) throw new StoryError('Character not found', 404);
  await applyResourceRegeneration(db, characterId);
  const { character, chapters, missions } = await loadStory(db, characterId);
  if (!character) throw new StoryError('Character not found', 404);
  return { character, chapters, missions };
}

const characterView = (ch: Awaited<ReturnType<typeof storyFor>>['character']) => ({
  id: ch.id, gamertag: ch.gamertag, level: ch.level, health: ch.current_health, max_health: ch.max_health,
  energy: energyOf(ch), side: ch.story_side, ...storyElement(ch),
});

function chapterView(ch: StoryChapter, chapters: StoryChapter[], missions: StoryMission[], { level, story_side }: Pick<StoryCharacter, 'level' | 'story_side'>) {
  const mine = missions.filter((m) => m.chapter_number === ch.chapter_number);
  return {
    chapter_number: ch.chapter_number,
    part: ch.part,
    title: ch.title,
    description: ch.description,
    unlock_level: ch.unlock_level,
    library_url: ch.library_url,
    locked: chapterLock(chapters, ch.chapter_number, level),
    completed: !!ch.completed,
    missions_total: mine.length,
    missions_mastered: mine.filter(isMastered).length,
    fights: mine.filter((m) => m.boss_json).length,
    // Which power it teaches can wait on who you choose to be.
    ability: ch.ability_id && (ch.completed || story_side || !ch.by_side)
      ? { name: ch.ability_name, description: ch.ability_description, attack: ch.ability_attack, defense: ch.ability_defense }
      : null,
  };
}

story.get('/', async (c) => {
  const { character, chapters, missions } = await storyFor(c);
  return c.json({
    data: {
      character: characterView(character),
      parts: STORY_PARTS.filter((p) => chapters.some((ch) => ch.part === p.part)),
      chapters: chapters.map((ch) => chapterView(ch, chapters, missions, character)),
    },
  });
});

story.get('/:chapter{[0-9]+}', async (c) => {
  const n = Number(c.req.param('chapter'));
  const { character, chapters, missions } = await storyFor(c);
  const chapter = chapters.find((ch) => ch.chapter_number === n);
  if (!chapter) throw new StoryError('No such chapter.', 404);

  const view = chapterView(chapter, chapters, missions, character);
  const mine = missions.filter((m) => m.chapter_number === n);
  const budget = chapterXpBudget(chapters, n);
  const next = chapters.find((ch) => ch.chapter_number === n + 1);
  return c.json({
    data: {
      character: characterView(character),
      chapter: view,
      part: STORY_PARTS.find((p) => p.part === chapter.part) ?? null,
      next: next ? { chapter_number: next.chapter_number, part: next.part, title: next.title, locked: chapterLock(chapters, n + 1, character.level) } : null,
      missions: mine.map((m) => {
        // A scene you haven't reached keeps its text to itself, and so does one you haven't picked a side for.
        const open = !view.locked && !needsSide(m, character.story_side) && missionOpen(mine, m);
        const boss = parseBoss(m.boss_json);
        return {
          id: m.id,
          scene_number: m.scene_number,
          name: m.name,
          description: open ? m.description : null,
          open,
          energy_cost: m.energy_cost,
          runs: m.runs,
          mastery_runs: m.mastery_runs,
          mastered: isMastered(m),
          xp: isMastered(m) ? 0 : xpPerRun(m, mine, budget),
          currency_min: m.currency_reward_min,
          currency_max: m.currency_reward_max,
          boss: boss ? { name: boss.name, element: boss.element ?? null } : null,
        };
      }),
    },
  });
});

story.post('/missions/:id', async (c) => {
  const db = c.env.DB;
  const characterId = await actingCharId(db, c, c.get('user').id);
  if (!characterId) throw new StoryError('Character not found', 404);
  return c.json({ data: await playMission(db, characterId, c.req.param('id')) });
});

/** Who to be in Part Three: { side: 'levi' | 'mercy' }. It can be changed at any time. */
story.post('/side', async (c) => {
  const db = c.env.DB;
  const characterId = await actingCharId(db, c, c.get('user').id);
  if (!characterId) throw new StoryError('Character not found', 404);
  const body = await c.req.json().catch(() => null) as { side?: unknown } | null;
  return c.json({ data: { side: await chooseSide(db, characterId, body?.side) } });
});

export default story;
