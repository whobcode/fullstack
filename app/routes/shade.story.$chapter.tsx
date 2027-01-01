import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { Link, useParams } from "react-router-dom";
import { apiClient } from "../lib/api";
import { useActiveCharacter } from "../lib/ActiveCharacterContext";
import { Breadcrumb } from "../components/Breadcrumb";
import { BattleArena } from "../components/BattleArena";
import { CharacterAvatar } from "../components/CharacterAvatar";
import { EnergyMeter } from "../components/EnergyMeter";
import { StorySidePicker } from "../components/StorySidePicker";
import { StoryScene, sceneLength, type SceneMood } from "../components/StoryScene";
import { StoryPictureFrame, StoryPictureShow } from "../components/StoryPictures";
import { chapterPictures, scenePicture, type StoryPicture } from "../lib/storyPictures";
import {
  abilityWorth, chapterLabel, partLabel, sideName, type MissionOutcome, type StoryChapter, type StoryCharacter, type StoryMission, type StoryPart,
} from "../lib/story";

type ChapterData = {
  character: StoryCharacter;
  chapter: StoryChapter;
  part: StoryPart | null;
  next: { chapter_number: number; part: number; title: string; locked: string | null } | null;
  missions: StoryMission[];
};

/** One chapter: its scenes, played in order. */
export default function StoryChapterPage() {
  const n = Number(useParams().chapter);
  const { activeCharacter, activeId, refresh, loading: loadingCharacter } = useActiveCharacter();
  const [data, setData] = useState<ChapterData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // The latest run, shown under its mission until the next one.
  const [outcome, setOutcome] = useState<{ missionId: string; result?: MissionOutcome; error?: string; key: number } | null>(null);
  const runKey = useRef(0);

  const withChar = useCallback((p: string) => `${p}?character_id=${encodeURIComponent(activeId ?? "")}`, [activeId]);

  const load = useCallback(async () => {
    if (!activeId) return;
    try {
      const r = await apiClient.get<{ data: ChapterData }>(withChar(`/game/story/${n}`));
      setData(r.data);
      setError(null);
    } catch (e: any) {
      setError(e?.message || "Could not load the chapter.");
    }
  }, [activeId, n, withChar]);

  useEffect(() => { setData(null); setOutcome(null); load(); }, [load]);

  const play = async (m: StoryMission) => {
    setBusy(m.id);
    const key = ++runKey.current;
    try {
      const r = await apiClient.post<{ data: MissionOutcome }>(withChar(`/game/story/missions/${m.id}`), {});
      setOutcome({ missionId: m.id, result: r.data, key });
    } catch (e: any) {
      setOutcome({ missionId: m.id, error: e?.message || "That didn't go through.", key });
    }
    await Promise.all([load(), refresh()]);
    setBusy(null);
  };

  if (!activeCharacter && !loadingCharacter) {
    return <div className="p-6 text-shade-red-300">No character selected. <Link to="/shade/dashboard" className="underline">Dashboard</Link></div>;
  }

  const crumbs = [{ label: "Dashboard", to: "/shade/dashboard" }, { label: "Story", to: "/shade/story" }];
  if (!data) {
    return (
      <div className="p-4 max-w-3xl mx-auto space-y-5">
        <Breadcrumb items={[...crumbs, { label: Number.isNaN(n) ? "Chapter" : chapterLabel(n) }]} />
        <p className={error ? "text-shade-red-500" : "text-shade-red-400"}>{error ?? "Turning the page…"}</p>
      </div>
    );
  }

  const { character, chapter, part, missions, next } = data;
  const choosing = part?.plays === null;
  const unspent = activeCharacter?.unspent_stat_points ?? 0;
  const pictures = chapterPictures(chapter.library_url);
  // Where you are in the book, said plainly.
  const place = [part && partLabel(part.part), n > 0 && chapterLabel(n), part?.plays && `you are ${sideName(part.plays)}`].filter(Boolean).join(", ");

  return (
    <div className="p-4 max-w-3xl mx-auto space-y-5">
      <Breadcrumb items={[...crumbs, { label: chapter.title }]} />

      <header className="space-y-3">
        {/* The chapter's title is set on its own ground: the live scene, with you standing in it. */}
        {chapter.locked ? (
          <div>
            <p className="text-sm text-fuchsia-300">{place}</p>
            <h1 className="text-3xl font-bold neon-text">{chapter.title}</h1>
          </div>
        ) : (
          (() => {
            const title = (
              <div className="absolute inset-x-0 bottom-0 pt-16 pb-4 px-4 sm:px-5 pointer-events-none">
                <p className="text-sm text-fuchsia-200/90">{place}</p>
                <h1 className="text-3xl sm:text-4xl font-bold neon-text leading-tight text-balance">{chapter.title}</h1>
              </div>
            );
            // Your fighter on the chapter's ground: shown when the book has no pictures here, or they won't load.
            const scene = (
              <StoryScene
                mood="idle" element={character.element} mastery={character.mastery} className="h-48 sm:h-60 -mx-4 sm:mx-0 rounded-none sm:rounded-md"
                label={`${character.gamertag ?? "You"}, waiting on the ground of the chapter`}
              >
                <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-transparent pointer-events-none" />
                {title}
              </StoryScene>
            );
            return pictures.length ? (
              <StoryPictureShow
                pictures={pictures} element={character.element} mastery={character.mastery} fallback={scene}
                className="h-60 sm:h-80 -mx-4 sm:mx-0 sm:rounded-md"
              >
                {title}
              </StoryPictureShow>
            ) : scene;
          })()
        )}
        {chapter.description && <p className="text-shade-red-200/90 leading-relaxed">{chapter.description}</p>}
        <div className="text-sm space-y-1">
            {chapter.ability && (
              <p className={chapter.completed ? "text-amber-300" : "text-shade-ash"}>
                {chapter.completed ? "Learned" : "Master every scene to learn"} <b className="text-amber-300">{chapter.ability.name}</b>
                <span className="text-shade-ash"> · {abilityWorth(chapter.ability)}</span>
              </p>
            )}
            {chapter.library_url && (
              <a href={chapter.library_url} target="_blank" rel="noreferrer" className="inline-block text-fuchsia-300 underline underline-offset-2 hover:text-fuchsia-200">
                Read this chapter in the Library ↗
              </a>
            )}
        </div>
      </header>

      {/* Stays in view: it's what every button on this page spends. */}
      <div className="sticky top-0 z-30 -mx-4 px-4 py-3 bg-black/90 backdrop-blur border-y border-white/10 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2 min-w-0">
          <CharacterAvatar src={activeCharacter?.avatar_url} name={character.gamertag ?? "?"} size="sm" />
          <div className="min-w-0 text-sm">
            <p className="font-bold text-shade-red-100 truncate">{character.gamertag}</p>
            <p className="text-xs text-shade-ash">
              <span className="whitespace-nowrap">Lv.{character.level}</span>
              {unspent > 0 && <> <Link to={`/shade/character/${character.id}`} className="text-sky-300 underline underline-offset-2 whitespace-nowrap">{unspent} points<span className="hidden sm:inline"> to spend</span></Link></>}
            </p>
          </div>
        </div>
        <EnergyMeter energy={character.energy} onTick={load} />
      </div>

      {chapter.locked ? (
        <p className="p-4 rounded-xl border border-white/10 bg-shade-black-950/60 text-shade-red-300">🔒 This chapter isn't open yet. {chapter.locked}.</p>
      ) : (
        <div className="space-y-5">
          {/* Changing sides clears the last result: it was told from the other one. */}
          {choosing && <StorySidePicker characterId={character.id} side={character.side} onChange={() => { setOutcome(null); return load(); }} />}
          {(!choosing || character.side) && (
            <ol className="space-y-3">
              {missions.map((m, i) => (
                <li key={m.id}>
                  <MissionCard
                    picture={scenePicture(pictures, i, missions.length)} pictureVariant={i}
                    mission={m} energy={character.energy.current} busy={busy} onPlay={() => play(m)}
                    outcome={outcome?.missionId === m.id ? outcome : null}
                    avatar={activeCharacter?.avatar_url} sheet={`/shade/character/${character.id}`} unspent={unspent}
                    element={character.element} mastery={character.mastery}
                  />
                </li>
              ))}
            </ol>
          )}
        </div>
      )}

      {chapter.completed && (
        <div className="p-5 rounded-xl border border-emerald-600/50 bg-emerald-950/20 text-center space-y-3">
          <p className="font-bold text-emerald-300">{chapter.title}: finished</p>
          {next && next.part !== chapter.part && <p className="text-sm text-shade-red-200">That's the end of {partLabel(chapter.part)}.</p>}
          {next ? (
            next.locked
              ? <p className="text-sm text-shade-red-200">Next is {next.title}. {next.locked}.</p>
              : <Link to={`/shade/story/${next.chapter_number}`} className="inline-block px-5 py-2.5 rounded-lg font-bold bg-gradient-to-r from-fuchsia-700 to-fuchsia-500 text-white">Next: {next.title} →</Link>
          ) : (
            <p className="text-sm text-shade-red-200">That's the end of the book.</p>
          )}
        </div>
      )}
    </div>
  );
}

function MissionCard({ mission: m, energy, busy, onPlay, outcome, avatar, sheet, unspent, element, mastery, picture, pictureVariant }: {
  mission: StoryMission;
  energy: number;
  busy: string | null;
  onPlay: () => void;
  outcome: { result?: MissionOutcome; error?: string; key: number } | null;
  avatar?: string | null;
  sheet: string;
  unspent: number;
  element?: string | null;
  mastery?: string | null;
  /** The book's picture for this scene, when the chapter has pictures. */
  picture?: StoryPicture | null;
  pictureVariant?: number;
}) {
  if (!m.open) {
    return (
      <div className="p-4 rounded-xl border border-white/10 bg-shade-black-950/60 opacity-70 flex items-baseline justify-between gap-3">
        <h2 className="font-bold text-shade-red-200"><SceneNumber n={m.scene_number} />{m.name}</h2>
        <span className="text-xs text-shade-ash whitespace-nowrap">🔒 Play the scene before it</span>
      </div>
    );
  }

  const short = energy < m.energy_cost;
  return (
    <article className={`p-4 rounded-xl border bg-gradient-to-br from-shade-black-800 to-black overflow-hidden ${
      m.boss ? "border-shade-red-700/70" : m.mastered ? "border-emerald-700/40" : "border-fuchsia-800/50"
    }`}>
      {picture && (
        <StoryPictureFrame
          picture={picture} variant={pictureVariant} element={element} mastery={mastery}
          className="-mx-4 -mt-4 mb-4 aspect-[16/9] max-h-64 sm:max-h-72"
        />
      )}
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-bold text-lg text-shade-red-100"><SceneNumber n={m.scene_number} />{m.name}</h2>
        {m.boss && (
          <span className="text-xs text-shade-red-300 whitespace-nowrap">⚔️ {m.boss.name}{m.boss.element && <span className="capitalize text-amber-200"> · {m.boss.element}</span>}</span>
        )}
      </div>
      <p className="mt-2 text-[15px] leading-relaxed text-shade-red-100/90">{m.description}</p>

      <div className="mt-4 flex items-center justify-between gap-x-4 gap-y-3 flex-wrap">
        <div className="space-y-1.5">
          <Mastery runs={m.runs} of={m.mastery_runs} mastered={m.mastered} fight={!!m.boss} />
          <p className="text-xs text-shade-ash">
            {m.xp > 0 && <span className="text-sky-300">+{m.xp.toLocaleString()} XP · </span>}
            <span className="text-amber-200">{m.currency_min.toLocaleString()}–{m.currency_max.toLocaleString()} currency</span>
          </p>
        </div>
        <button
          onClick={onPlay}
          disabled={busy !== null || short}
          className={`px-5 py-2.5 rounded-lg font-bold text-white disabled:opacity-50 disabled:cursor-not-allowed transition-all ${
            m.boss
              ? "bg-gradient-to-r from-shade-red-800 to-shade-red-600 hover:from-shade-red-700 hover:to-shade-red-500"
              : "bg-gradient-to-r from-fuchsia-800 to-fuchsia-600 hover:from-fuchsia-700 hover:to-fuchsia-500"
          }`}
        >
          {busy === m.id ? "…" : m.boss ? (m.mastered ? "Fight again" : "Fight") : m.mastered ? "Do it again" : "Do it"}
          <span className="ml-2 font-normal text-white/90">⚡{m.energy_cost}</span>
        </button>
      </div>
      {short && busy === null && <p className="mt-2 text-xs text-shade-ash text-right">Not enough energy yet.</p>}

      <div aria-live="polite">
        {outcome?.error && <p className="mt-3 text-sm text-shade-red-500">{outcome.error}</p>}
        {outcome?.result && (
          <Outcome key={outcome.key} result={outcome.result} avatar={avatar} sheet={sheet} unspent={unspent} element={element} mastery={mastery} />
        )}
      </div>
    </article>
  );
}

const SceneNumber = ({ n }: { n: number }) => <span className="text-shade-ash font-normal mr-2 tabular-nums">{n}.</span>;

function Mastery({ runs, of, mastered, fight }: { runs: number; of: number; mastered: boolean; fight: boolean }) {
  if (mastered) return <p className="text-xs font-bold text-emerald-300">Mastered ✓</p>;
  if (fight) return <p className="text-xs text-shade-red-300">Win once to master</p>;
  return (
    <div className="flex items-center gap-1.5" role="img" aria-label={`${runs} of ${of} runs to master`}>
      {Array.from({ length: of }, (_, i) => (
        <span key={i} className={`w-5 h-1.5 rounded-full ${i < runs ? "bg-fuchsia-400" : "bg-white/15"}`} />
      ))}
      <span className="text-xs text-shade-ash ml-1">{runs}/{of}</span>
    </div>
  );
}

function Outcome({ result: r, avatar, sheet, unspent, element, mastery }: {
  result: MissionOutcome; avatar?: string | null; sheet: string; unspent: number; element?: string | null; mastery?: string | null;
}) {
  // A scene without a fight plays out on the stage first, and its words come in after it.
  const mood: SceneMood = r.chapter_mastered ? "chapter" : r.mission.newly_mastered ? "mastered" : "scene";
  const delay = r.battle ? 0 : Math.max(0, sceneLength(mood) - 900);
  const reveal = (extra = 0) => ({ className: "shade-story-reveal", style: { "--reveal-delay": `${delay + extra}ms` } as CSSProperties });
  return (
    // On a phone the result sits straight in the card: a second box would squeeze the arena.
    <div className={`mt-4 pt-4 border-t space-y-3 sm:p-4 sm:rounded-lg sm:border ${
      r.won ? "border-emerald-700/50 sm:bg-emerald-950/20" : "border-shade-red-700/60 sm:bg-shade-red-950/30"
    }`}>
      {r.battle && (
        <>
          <p className={`font-bold text-lg ${r.won ? "text-emerald-300" : "text-shade-red-300"}`}>{r.won ? "You won" : "You lost"}</p>
          <div className="-mx-2 sm:mx-0"><BattleArena battle={r.battle} attackerAvatar={avatar} /></div>
        </>
      )}
      {!r.battle && (
        <div className="-mx-2 sm:mx-0">
          <StoryScene mood={mood} element={element} mastery={mastery} label={`${r.mission.name}, played out`} />
        </div>
      )}
      {r.text && <p {...reveal()}><span className="block text-[15px] leading-relaxed text-shade-red-100">{r.text}</span></p>}

      {r.won ? (
        <p className="text-sm font-bold shade-story-reveal" style={reveal(150).style}>
          {r.xp_gained > 0 && <span className="text-sky-300">+{r.xp_gained.toLocaleString()} XP </span>}
          <span className="text-amber-300">+{r.currency_gained.toLocaleString()} currency</span>
          {r.mission.newly_mastered && <span className="text-emerald-300"> · Mastered ✓</span>}
        </p>
      ) : (
        <p className="text-sm text-shade-red-200">
          Only the energy is spent: story fights don't touch your health.{" "}
          {unspent > 0
            ? <Link to={sheet} className="text-sky-300 underline underline-offset-2">You have {unspent} points to spend</Link>
            : <Link to="/shade/store" className="text-sky-300 underline underline-offset-2">The store sells abilities</Link>}
          {unspent > 0 ? ", and health and defense go a long way here." : " if you need more to work with."}
        </p>
      )}

      {r.level_up && (
        <p className="text-sm text-emerald-300 font-bold">
          Level {r.level_up.new_level}! <Link to={sheet} className="text-sky-300 underline underline-offset-2 font-normal">+{r.level_up.stat_points_gained} points to spend</Link>
        </p>
      )}
      {r.chapter_mastered?.ability && (
        <div className="p-3 rounded-lg border border-amber-500/50 bg-amber-950/30 shade-learned" style={reveal(300).style}>
          <p className="font-bold text-amber-300">You learned {r.chapter_mastered.ability.name}</p>
          <p className="text-sm text-shade-red-100/90">{r.chapter_mastered.ability.description}</p>
          <p className="text-xs text-shade-ash mt-1">{abilityWorth(r.chapter_mastered.ability)}, in every fight from now on.</p>
        </div>
      )}
    </div>
  );
}
