import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { apiClient } from "../lib/api";
import { useActiveCharacter } from "../lib/ActiveCharacterContext";
import { Breadcrumb } from "../components/Breadcrumb";
import { EnergyMeter } from "../components/EnergyMeter";
import { StorySidePicker } from "../components/StorySidePicker";
import { chapterLabel, partLabel, sideName, type StoryChapter, type StoryCharacter, type StoryPart } from "../lib/story";
import { chapterPictures } from "../lib/storyPictures";

type StoryData = { character: StoryCharacter; parts: StoryPart[]; chapters: StoryChapter[] };

/** Story mode: the chapters of Shadow & Light, and how far this character has got. */
export default function StoryPage() {
  const { activeCharacter, activeId, loading: loadingCharacter } = useActiveCharacter();
  const [data, setData] = useState<StoryData | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!activeId) return;
    try {
      const r = await apiClient.get<{ data: StoryData }>(
        `/game/story?character_id=${encodeURIComponent(activeId)}`,
      );
      setData(r.data);
      setError(null);
    } catch (e: any) {
      setError(e?.message || "Could not load the story.");
    }
  }, [activeId]);

  useEffect(() => { load(); }, [load]);

  if (!activeCharacter && !loadingCharacter) {
    return <div className="p-6 text-shade-red-300">No character selected. <Link to="/shade/dashboard" className="underline">Dashboard</Link></div>;
  }

  // The one to play next: the first chapter that's open and not finished.
  const current = data?.chapters.find((ch) => !ch.locked && !ch.completed);
  const here = data?.parts.find((p) => p.part === (current?.part ?? data.chapters[data.chapters.length - 1]?.part));
  const you = here && (here.plays ?? data?.character.side);
  const mastered = data?.chapters.filter((ch) => ch.completed).length ?? 0;

  return (
    <div className="p-4 max-w-3xl mx-auto space-y-5">
      <Breadcrumb items={[{ label: "Dashboard", to: "/shade/dashboard" }, { label: "Story" }]} />

      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-3xl font-bold neon-text">Shadow &amp; Light</h1>
          <p className="text-shade-red-300 text-sm mt-1">
            {here && partLabel(here.part)}{here && ". "}
            {you && <>You are {sideName(you)}{data?.character.gamertag ? `, with ${data.character.gamertag}'s strength.` : "."}</>}
            {here && !you && "Levi or Mercy: you choose."}
          </p>
        </div>
        {data && <EnergyMeter energy={data.character.energy} onTick={load} />}
      </div>

      {error && <p className="text-shade-red-500">{error}</p>}
      {!data && !error && <p className="text-shade-red-400">Opening the book…</p>}

      {data && (
        <>
          <p className="text-sm text-shade-ash">
            Every scene is a mission. Missions spend energy and pay XP and currency; master all of them to finish a chapter and
            learn a power. At level 100 the whole story is open. {mastered} of {data.chapters.length} chapters finished.
          </p>
          {data.parts.map((part) => (
            <PartSection
              key={part.part} part={part} character={data.character} current={current?.chapter_number} startOpen={part.part === here?.part}
              chapters={data.chapters.filter((ch) => ch.part === part.part)} onSide={load}
            />
          ))}
        </>
      )}
    </div>
  );
}

/** One part of the book. The one you're in starts open; the others fold away. */
function PartSection({ part, chapters, character, current, startOpen, onSide }: {
  part: StoryPart; chapters: StoryChapter[]; character: StoryCharacter; current?: number; startOpen: boolean; onSide: () => Promise<void>;
}) {
  const [open, setOpen] = useState(startOpen);
  const done = chapters.filter((ch) => ch.completed).length;
  const choosing = part.plays === null;
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)} className="group space-y-3">
      <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden flex items-center justify-between gap-3 py-3 border-b border-fuchsia-800/50 hover:border-fuchsia-500/70 focus-visible:outline-2 focus-visible:outline-fuchsia-400 rounded-sm">
        <div className="min-w-0">
          <h2 className="text-xl font-bold text-shade-red-100">
            <span className="block text-xs text-fuchsia-300 font-normal tracking-widest uppercase">{partLabel(part.part)}</span>
            {part.title}
          </h2>
          <p className="text-xs text-shade-ash mt-0.5">
            {choosing ? "You are Levi or Mercy" : `You are ${sideName(part.plays!)}`} · {done} of {chapters.length} finished
          </p>
        </div>
        <span aria-hidden="true" className="text-fuchsia-300 transition-transform group-open:rotate-90">▶</span>
      </summary>
      {choosing && chapters.some((ch) => !ch.locked) && <StorySidePicker characterId={character.id} side={character.side} onChange={onSide} />}
      <ol className="space-y-3">
        {chapters.map((ch) => (
          <li key={ch.chapter_number}>
            <ChapterCard chapter={ch} current={ch.chapter_number === current} />
          </li>
        ))}
      </ol>
    </details>
  );
}

function ChapterCard({ chapter: ch, current }: { chapter: StoryChapter; current: boolean }) {
  const pct = ch.missions_total ? (ch.missions_mastered / ch.missions_total) * 100 : 0;
  // The chapter's first picture from the book, once it's open.
  const cover = ch.locked ? null : chapterPictures(ch.library_url)[0];
  const body = (
    <div className="flex gap-4">
      <div className="flex-1 min-w-0">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="font-bold text-lg text-shade-red-100 min-w-0">
          {ch.chapter_number > 0 && (
            <span className="block sm:inline text-xs text-fuchsia-300 sm:mr-2 font-normal tracking-widest uppercase">{chapterLabel(ch.chapter_number)}</span>
          )}
          {ch.title}
        </h3>
        <span className={`text-xs whitespace-nowrap font-bold ${ch.completed ? "text-emerald-300" : ch.locked ? "text-shade-ash font-normal" : "text-fuchsia-300"}`}>
          {ch.completed ? "Finished ✓" : ch.locked ? `🔒 ${ch.locked}` : current ? (ch.missions_mastered ? "Continue →" : "Play →") : "Open →"}
        </span>
      </div>
      {ch.description && <p className="text-sm text-shade-red-200/80 mt-2 leading-relaxed">{ch.description}</p>}
      <div className="flex items-center gap-3 mt-3 text-xs text-shade-ash">
        <div className="h-1.5 flex-1 max-w-[10rem] rounded-full bg-shade-black-950 border border-white/10 overflow-hidden" aria-hidden="true">
          <div className="h-full bg-fuchsia-500" style={{ width: `${pct}%` }} />
        </div>
        <span>{ch.missions_mastered}/{ch.missions_total} mastered</span>
        {ch.fights > 0 && <span>⚔️ {ch.fights === 1 ? "1 fight" : `${ch.fights} fights`}</span>}
        {ch.ability && <span className={ch.completed ? "text-amber-300" : ""}>{ch.completed ? "Learned" : "Teaches"} {ch.ability.name}</span>}
      </div>
      </div>
      {cover && (
        <img
          src={cover.src} alt="" loading="lazy" decoding="async"
          className="shrink-0 self-start w-20 h-20 sm:w-32 sm:h-24 rounded-lg object-cover border border-white/10"
        />
      )}
    </div>
  );

  const box = "block p-4 rounded-xl border transition-all";
  if (ch.locked) return <div className={`${box} bg-shade-black-950/60 border-white/10 opacity-70`}>{body}</div>;
  return (
    <Link
      to={`/shade/story/${ch.chapter_number}`}
      className={`${box} bg-gradient-to-br from-fuchsia-950/25 via-shade-black-900 to-black hover:border-fuchsia-400/80 focus-visible:outline-2 focus-visible:outline-fuchsia-400 ${
        current ? "border-fuchsia-500/70 shadow-lg shadow-fuchsia-950/40" : "border-fuchsia-800/40"
      }`}
    >
      {body}
    </Link>
  );
}
