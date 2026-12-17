import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiClient } from '../lib/api';
import { useAuth } from '../lib/AuthContext';
import { useActiveCharacter } from '../lib/ActiveCharacterContext';
import { SquarePayment } from '../components/SquarePayment';
import { BankPanel } from '../components/BankPanel';
import { CharacterAvatar } from '../components/CharacterAvatar';
import { useStatBreakdowns } from '../lib/useStatBreakdowns';

type SlotInfo = {
  totalSlots: number;
  freeSlots: number;
  availableSlots: number[];
  characters: CharacterSlot[];
  slotPrices: Record<number, number>;
  canCreateMore: boolean;
};

type CharacterSlot = {
  id: string;
  slot_number: number;
  gamertag: string | null;
  class: string | null;
  level: number;
  first_game_access_completed: boolean;
  unspent_stat_points?: number;
  avatar_url?: string | null;
};

type Character = {
  id: string;
  slot_number: number;
  gamertag: string;
  class: string;
  level: number;
  xp: number;
  hp: number;
  atk: number;
  def: number;
  mp: number;
  spd: number;
  unspent_stat_points: number;
  current_health: number;
  max_health: number;
  unbanked_currency: number;
  avatar_url: string | null;
  wins: number;
  losses: number;
  kills: number;
  deaths: number;
  first_game_access_completed: boolean;
};

// Character slot selector component
function CharacterSlotSelector({
  slotInfo,
  selectedCharacterId,
  onSelectCharacter,
  onCreateNew,
  onPurchaseSlot,
}: {
  slotInfo: SlotInfo;
  selectedCharacterId: string | null;
  onSelectCharacter: (id: string) => void;
  onCreateNew: (slot: number) => void;
  onPurchaseSlot: (slot: number) => void;
}) {
  const slots = [];

  for (let i = 1; i <= slotInfo.totalSlots; i++) {
    const char = slotInfo.characters.find(c => c.slot_number === i);
    const isAvailable = slotInfo.availableSlots.includes(i);
    const needsPurchase = i > slotInfo.freeSlots && !isAvailable;
    const price = slotInfo.slotPrices[i];

    slots.push(
      <div
        key={i}
        className={`p-3 rounded-lg border-2 transition-all cursor-pointer ${
          char && selectedCharacterId === char.id
            ? 'border-shade-red-500 bg-shade-black-700 neon-glow'
            : char
            ? 'border-shade-red-800 bg-shade-black-800 hover:border-shade-red-600'
            : isAvailable
            ? 'border-shade-black-600 bg-shade-black-900 hover:border-shade-red-700 border-dashed'
            : 'border-shade-black-700 bg-shade-black-950 opacity-60'
        }`}
        onClick={() => {
          if (char && char.first_game_access_completed) {
            onSelectCharacter(char.id);
          } else if (char && !char.first_game_access_completed) {
            onSelectCharacter(char.id);
          } else if (isAvailable) {
            onCreateNew(i);
          } else if (needsPurchase) {
            onPurchaseSlot(i);
          }
        }}
      >
        <div className="text-xs text-shade-red-400 mb-1">Slot {i}</div>
        {char ? (
          <>
            <div className="flex items-center gap-1.5 justify-center">
              <CharacterAvatar src={char.avatar_url} name={char.gamertag} size="sm" />
              <div className="font-bold text-shade-red-100 truncate">{char.gamertag || 'Setup Required'}</div>
            </div>
            <div className="text-sm text-shade-red-300">
              {char.class ? `${char.class} Lv.${char.level}` : 'Incomplete'}
            </div>
            {char.first_game_access_completed && (
              <Link
                to={`/shade/character/${char.id}`}
                onClick={(e) => e.stopPropagation()}
                className="mt-1 inline-block text-[10px] text-sky-300 hover:text-sky-200 hover:underline"
              >
                open sheet →
              </Link>
            )}
            {(char.unspent_stat_points ?? 0) > 0 && (
              <div className="mt-1 text-[10px] text-amber-300">{char.unspent_stat_points} unspent</div>
            )}
          </>
        ) : isAvailable ? (
          <div className="text-shade-red-400 text-sm">+ Create New</div>
        ) : (
          <div className="text-shade-black-500 text-sm">
            Locked - ${(price / 100).toFixed(2)}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="mb-6">
      <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
        <h2 className="text-lg font-bold neon-text">Character Slots</h2>
        <Link
          to="/shade/store"
          className="px-3 py-1.5 rounded-lg text-xs font-bold bg-shade-black-800 border border-amber-700/50 text-amber-300 hover:bg-amber-900/30 transition-all"
        >
          🛒 Store
        </Link>
      </div>
      <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-7 gap-2">{slots}</div>
    </div>
  );
}

// The eight crystals that answer to a hand. Love and Hate rose with them and
// answer to nobody, so they are not choices. A kies warrior conjures none of it.
const ELEMENT_OPTIONS = [
  { id: 'light', label: 'Light' },
  { id: 'darkness', label: 'Darkness' },
  { id: 'air', label: 'Air' },
  { id: 'fire', label: 'Fire' },
  { id: 'water', label: 'Water' },
  { id: 'earth', label: 'Earth' },
  { id: 'energy', label: 'Energy' },
  { id: 'ice', label: 'Ice' },
] as const;

const ELEMENTLESS_CLASS = 'kies';

const SELECT_CLASS =
  'w-full p-2 rounded-lg bg-shade-black-950 border border-shade-red-800/50 text-shade-red-100 focus:outline-none focus:ring-2 focus:ring-shade-red-500 transition-all';

function ElementPicker({
  charClass,
  value,
  onChange,
}: {
  charClass: string;
  value: string;
  onChange: (element: string) => void;
}) {
  if (charClass === ELEMENTLESS_CLASS) {
    return (
      <div>
        <label className="block text-shade-red-100">Element</label>
        <p className="text-xs text-shade-red-400 mt-1">
          A kies warrior conjures nothing. No element answers to you — and none tells against you either:
          advantage and disadvantage both pass you by.
        </p>
      </div>
    );
  }
  return (
    <div>
      <label className="block text-shade-red-100">Element</label>
      <select value={value} onChange={(e) => onChange(e.target.value)} className={SELECT_CLASS}>
        {ELEMENT_OPTIONS.map((e) => (
          <option key={e.id} value={e.id}>
            {e.label}
          </option>
        ))}
      </select>
      <p className="text-xs text-shade-red-400 mt-1">One element to each being, never more. Light and Darkness answer only to each other.</p>
    </div>
  );
}

// New character creation form
function CreateCharacterForm({
  slotNumber,
  onComplete,
  onCancel,
}: {
  slotNumber: number;
  onComplete: () => void;
  onCancel: () => void;
}) {
  const [gamertag, setGamertag] = useState('');
  const [selectedClass, setSelectedClass] = useState('phoenix');
  const [element, setElement] = useState('fire');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await apiClient.post('/game/characters/create', {
        gamertag,
        class: selectedClass,
        element: selectedClass === ELEMENTLESS_CLASS ? null : element,
        slotNumber,
      });
      onComplete();
    } catch (err: any) {
      const errorMsg = typeof err === 'string' ? err : (err?.message || 'An error occurred');
      setError(errorMsg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-md mx-auto p-6 rounded-xl bg-gradient-to-br from-shade-black-800 via-shade-black-900 to-black border border-shade-red-800/60 shadow-[0_0_25px_rgba(255,42,42,0.15)]">
      <h2 className="text-xl font-bold mb-4 neon-text">Create Character (Slot {slotNumber})</h2>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="block text-shade-red-100">Gamertag</label>
          <input
            type="text"
            value={gamertag}
            onChange={(e) => setGamertag(e.target.value)}
            className="w-full p-2 rounded-lg bg-shade-black-950 border border-shade-red-800/50 text-shade-red-100 focus:outline-none focus:ring-2 focus:ring-shade-red-500 transition-all"
            required
            minLength={3}
            maxLength={20}
            pattern="^[a-zA-Z0-9_-]+$"
          />
          <p className="text-xs text-shade-red-400 mt-1">3-20 characters, letters, numbers, _ and - only</p>
        </div>
        <div>
          <label className="block text-shade-red-100">Class</label>
          <select
            value={selectedClass}
            onChange={(e) => setSelectedClass(e.target.value)}
            className="w-full p-2 rounded-lg bg-shade-black-950 border border-shade-red-800/50 text-shade-red-100 focus:outline-none focus:ring-2 focus:ring-shade-red-500 transition-all"
          >
            <option value="phoenix">Phoenix Rider</option>
            <option value="dphoenix">Dark Phoenix Rider</option>
            <option value="dragon">Dragon Rider</option>
            <option value="ddragon">Dark Dragon Rider</option>
            <option value="kies">Kies Warrior</option>
          </select>
        </div>
        <ElementPicker charClass={selectedClass} value={element} onChange={setElement} />
        {error && <p className="text-shade-red-600">{error}</p>}
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="flex-1 bg-shade-black-700 border border-shade-red-800 text-shade-red-400 hover:bg-shade-black-600 transition-all p-2 rounded"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={loading}
            className="flex-1 bg-gradient-to-r from-shade-red-700 to-shade-red-500 text-white font-bold p-2.5 rounded-lg hover:from-shade-red-600 hover:to-shade-red-400 transition-all shadow-lg shadow-shade-red-900/40 disabled:opacity-50"
          >
            {loading ? 'Creating...' : 'Create Character'}
          </button>
        </div>
      </form>
    </div>
  );
}

// First access wizard for existing incomplete character
function FirstAccessWizard({
  characterId,
  onSetupComplete,
}: {
  characterId: string;
  onSetupComplete: () => void;
}) {
  const [gamertag, setGamertag] = useState('');
  const [selectedClass, setSelectedClass] = useState('phoenix');
  const [element, setElement] = useState('fire');
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiClient.post('/game/first-access', {
        gamertag,
        class: selectedClass,
        element: selectedClass === ELEMENTLESS_CLASS ? null : element,
      });
      onSetupComplete();
    } catch (err: any) {
      const errorMsg = typeof err === 'string' ? err : (err?.message || 'An error occurred');
      setError(errorMsg);
    }
  };

  return (
    <div className="max-w-md mx-auto p-6 rounded-xl bg-gradient-to-br from-shade-black-800 via-shade-black-900 to-black border border-shade-red-800/60 shadow-[0_0_25px_rgba(255,42,42,0.15)]">
      <h2 className="text-xl font-bold mb-4 neon-text">Complete Character Setup</h2>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="block text-shade-red-100">Gamertag</label>
          <input
            type="text"
            value={gamertag}
            onChange={(e) => setGamertag(e.target.value)}
            className="w-full p-2 rounded-lg bg-shade-black-950 border border-shade-red-800/50 text-shade-red-100 focus:outline-none focus:ring-2 focus:ring-shade-red-500 transition-all"
            required
          />
        </div>
        <div>
          <label className="block text-shade-red-100">Class</label>
          <select
            value={selectedClass}
            onChange={(e) => setSelectedClass(e.target.value)}
            className="w-full p-2 rounded-lg bg-shade-black-950 border border-shade-red-800/50 text-shade-red-100 focus:outline-none focus:ring-2 focus:ring-shade-red-500 transition-all"
          >
            <option value="phoenix">Phoenix Rider</option>
            <option value="dphoenix">Dark Phoenix Rider</option>
            <option value="dragon">Dragon Rider</option>
            <option value="ddragon">Dark Dragon Rider</option>
            <option value="kies">Kies Warrior</option>
          </select>
        </div>
        <ElementPicker charClass={selectedClass} value={element} onChange={setElement} />
        {error && <p className="text-shade-red-600">{error}</p>}
        <button
          type="submit"
          className="w-full bg-gradient-to-r from-shade-red-700 to-shade-red-500 text-white font-bold p-2.5 rounded-lg hover:from-shade-red-600 hover:to-shade-red-400 transition-all shadow-lg shadow-shade-red-900/40"
        >
          Create Character
        </button>
      </form>
    </div>
  );
}

// Stat point allocation form
function AllocatePointsForm({
  character,
  onAllocationComplete,
}: {
  character: Character;
  onAllocationComplete: () => void;
}) {
  const [points, setPoints] = useState({ hp: 0, atk: 0, def: 0, spd: 0 });
  const [error, setError] = useState<string | null>(null);

  const STAT_META: Record<string, { label: string; accent: string; ring: string }> = {
    hp:  { label: 'HP',  accent: 'text-emerald-400', ring: 'focus:ring-emerald-400' },
    atk: { label: 'ATK', accent: 'text-rose-400',    ring: 'focus:ring-rose-400' },
    def: { label: 'DEF', accent: 'text-sky-400',     ring: 'focus:ring-sky-400' },
    spd: { label: 'SPD', accent: 'text-amber-400',   ring: 'focus:ring-amber-400' },
  };

  const totalAllocated = Object.values(points).reduce((sum, p) => sum + p, 0);

  const handlePointChange = (stat: keyof typeof points, value: number) => {
    const newValue = Math.max(0, value);
    const currentTotal = totalAllocated - (points[stat] || 0);
    if (currentTotal + newValue > character.unspent_stat_points) {
      return;
    }
    setPoints((prev) => ({ ...prev, [stat]: newValue }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (totalAllocated === 0) {
      setError('Allocate at least one point.');
      return;
    }
    try {
      await apiClient.post('/game/character/allocate-points', { characterId: character.id, ...points });
      setPoints({ hp: 0, atk: 0, def: 0, spd: 0 });
      onAllocationComplete();
    } catch (err: any) {
      setError(err.message);
    }
  };

  return (
    <div className="mt-6 p-5 rounded-xl bg-gradient-to-br from-shade-black-800 via-shade-black-900 to-black border border-shade-red-700/60 shadow-[0_0_25px_rgba(255,42,42,0.15)]">
      <h3 className="text-lg font-bold neon-text">
        {character.unspent_stat_points - totalAllocated} unspent stat points
      </h3>
      <p className="text-xs text-shade-red-400 mt-1 mb-3">Spend them to power up — experiment to find what each point does.</p>
      <form onSubmit={handleSubmit} className="space-y-2">
        {(Object.keys(points) as (keyof typeof points)[]).map((stat) => (
          <div key={stat} className="flex items-center justify-between gap-3 bg-shade-black-800/60 rounded-lg px-3 py-2 border border-white/5">
            <div className="flex items-baseline gap-2">
              <span className={`font-bold ${STAT_META[stat].accent}`}>{STAT_META[stat].label}</span>
            </div>
            <input
              type="number"
              min={0}
              value={points[stat]}
              onChange={(e) => handlePointChange(stat, parseInt(e.target.value, 10) || 0)}
              className={`w-24 p-1.5 rounded bg-shade-black-950 border border-white/10 text-shade-red-100 focus:outline-none focus:ring-2 ${STAT_META[stat].ring}`}
            />
          </div>
        ))}
        {error && <p className="text-shade-red-500 text-sm">{error}</p>}
        <button
          type="submit"
          className="w-full bg-gradient-to-r from-shade-red-700 to-shade-red-500 text-white font-bold p-2.5 rounded-lg mt-2 hover:from-shade-red-600 hover:to-shade-red-400 transition-all shadow-lg shadow-shade-red-900/40"
        >
          Allocate {totalAllocated > 0 ? `${totalAllocated} ` : ''}Points
        </button>
      </form>
    </div>
  );
}

type StoryChapter = {
  chapter_number: number;
  title: string;
  description: string | null;
  unlock_level: number;
};

// Part One of Shadow & Light. The chapters are listed and gated by level; the
// chapters themselves are not playable yet, so nothing here claims they are.
function StoryMode({ level }: { level: number }) {
  const [chapters, setChapters] = useState<StoryChapter[] | null>(null);
  const [available, setAvailable] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiClient
      .get<{ data: { available: boolean; chapters: StoryChapter[]; message?: string } }>('/game/story')
      .then((res) => {
        if (cancelled) return;
        setChapters(res.data.chapters ?? []);
        setAvailable(res.data.available);
      })
      .catch((err: any) => {
        if (!cancelled) setError(typeof err === 'string' ? err : err?.message || 'Could not load the story.');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (error) return <p className="text-shade-red-600 p-6">{error}</p>;
  if (!chapters) return <p className="text-shade-red-400 p-6">Opening the book…</p>;

  if (!available || chapters.length === 0) {
    return (
      <div className="p-8 rounded-xl bg-gradient-to-br from-fuchsia-950/30 via-shade-black-900 to-black border border-fuchsia-800/40 text-center">
        <div className="text-4xl mb-4">📖</div>
        <h2 className="text-2xl font-bold neon-text mb-2">Story Mode</h2>
        <p className="text-shade-red-300">Coming Soon!</p>
      </div>
    );
  }

  return (
    <div className="rounded-xl bg-gradient-to-br from-fuchsia-950/20 via-shade-black-900 to-black border border-fuchsia-800/40 p-6">
      <h2 className="text-2xl font-bold neon-text mb-1">Shadow &amp; Light</h2>
      <p className="text-shade-red-400 text-sm mb-6">Part One. You are Mercy.</p>
      <ol className="space-y-3">
        {chapters.map((ch) => {
          const locked = level < ch.unlock_level;
          return (
            <li
              key={ch.chapter_number}
              className={`p-4 rounded-lg border transition-all ${
                locked
                  ? 'bg-shade-black-950/60 border-shade-black-700 opacity-60'
                  : 'bg-shade-black-900/80 border-fuchsia-800/50'
              }`}
            >
              <div className="flex items-baseline justify-between gap-3">
                <h3 className="font-bold text-shade-red-100">
                  <span className="text-xs text-fuchsia-400 mr-2 font-normal tracking-widest uppercase">
                    {ch.chapter_number === 0 ? 'Prologue' : `Chapter ${ch.chapter_number}`}
                  </span>
                  {ch.chapter_number === 0 ? '' : ch.title}
                </h3>
                <span className="text-xs text-shade-red-400 whitespace-nowrap">
                  {locked ? `Level ${ch.unlock_level}` : 'Open'}
                </span>
              </div>
              {ch.description && <p className="text-sm text-shade-red-300/80 mt-2 leading-relaxed">{ch.description}</p>}
            </li>
          );
        })}
      </ol>
      <p className="text-shade-black-500 text-xs mt-6">
        The chapters are written. Playing through them is coming next.
      </p>
    </div>
  );
}

// Purchase slot confirmation modal with Square Payment
function PurchaseSlotModal({
  slotNumber,
  price,
  onSuccess,
  onCancel,
}: {
  slotNumber: number;
  price: number;
  onSuccess: () => void;
  onCancel: () => void;
}) {
  const [paymentSuccess, setPaymentSuccess] = useState(false);
  const [receiptUrl, setReceiptUrl] = useState<string | null>(null);

  const handlePaymentSuccess = (paymentId: string, receipt?: string) => {
    setPaymentSuccess(true);
    if (receipt) setReceiptUrl(receipt);
    // Auto-close after showing success
    setTimeout(() => {
      onSuccess();
    }, 2000);
  };

  const handlePaymentError = (error: string) => {
    console.error('Payment error:', error);
  };

  if (paymentSuccess) {
    return (
      <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50">
        <div className="rounded-xl bg-gradient-to-br from-shade-black-800 via-shade-black-900 to-black border border-shade-red-800/50 p-6 max-w-sm w-full mx-4 text-center">
          <div className="text-4xl mb-4">✅</div>
          <h2 className="text-xl font-bold neon-text mb-2">Payment Successful!</h2>
          <p className="text-shade-red-200 mb-4">
            Slot {slotNumber} has been unlocked.
          </p>
          {receiptUrl && (
            <a
              href={receiptUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm text-shade-red-400 hover:text-shade-red-300 underline"
            >
              View Receipt
            </a>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50">
      <div className="rounded-xl bg-gradient-to-br from-shade-black-800 via-shade-black-900 to-black border border-shade-red-800/50 p-6 max-w-md w-full mx-4">
        <h2 className="text-xl font-bold neon-text mb-4">Unlock Slot {slotNumber}</h2>
        <SquarePayment
          amount={price}
          slotNumber={slotNumber}
          onSuccess={handlePaymentSuccess}
          onError={handlePaymentError}
          onCancel={onCancel}
        />
      </div>
    </div>
  );
}

export default function GameDashboardPage() {
  const { user, refreshUser } = useAuth();
  // Stats must match the character sheet, so they come from the breakdown
  // rather than the stored columns.
  const { breakdowns, refresh: refreshBreakdowns } = useStatBreakdowns();
  const statOf = (label: string, fallback: number) =>
    breakdowns[character?.id ?? '']?.stats.find((r) => r.label === label)?.total ?? fallback;
  const abilityOf = (label: string) =>
    breakdowns[character?.id ?? '']?.stats.find((r) => r.label === label)?.ability ?? 0;
  const bonusOf = (label: string) =>
    breakdowns[character?.id ?? '']?.stats.find((r) => r.label === label)?.bonus ?? 0;
  const { activeId, setActive, characters: myChars } = useActiveCharacter();
  const [slotInfo, setSlotInfo] = useState<SlotInfo | null>(null);
  const [character, setCharacter] = useState<Character | null>(null);
  const [selectedCharacterId, setSelectedCharacterId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [battles, setBattles] = useState<any[]>([]);
  const [view, setView] = useState<'dashboard' | 'create' | 'setup' | 'story'>('dashboard');
  const [createSlot, setCreateSlot] = useState<number>(1);
  const [purchaseModal, setPurchaseModal] = useState<{ slot: number; price: number } | null>(null);

  const fetchSlotInfo = async () => {
    try {
      const res = await apiClient.get<{ data: SlotInfo }>('/game/slots');
      setSlotInfo(res.data);

      // Prefer the globally active character; else first completed character.
      const activeChar = res.data.characters.find((c) => c.id === activeId && c.first_game_access_completed);
      const completedChar = activeChar || res.data.characters.find((c) => c.first_game_access_completed);
      if (completedChar && !selectedCharacterId) {
        setSelectedCharacterId(completedChar.id);
      }

      // Check if there's an incomplete character that needs setup
      const incompleteChar = res.data.characters.find((c) => !c.first_game_access_completed);
      if (incompleteChar && !completedChar) {
        setSelectedCharacterId(incompleteChar.id);
        setView('setup');
      }
    } catch (err: any) {
      setError(err.message);
    }
  };

  const fetchCharacter = async (id: string) => {
    setLoading(true);
    try {
      const res = await apiClient.get<{ data: Character }>(`/game/character/${id}`);
      setCharacter(res.data);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const fetchBattles = async () => {
    try {
      const res = await apiClient.get<{ data: any[] }>('/game/battles');
      setBattles(res.data);
    } catch (err) {
      console.error('Failed to fetch battles', err);
    }
  };

  useEffect(() => {
    fetchSlotInfo().then(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (selectedCharacterId) {
      fetchCharacter(selectedCharacterId);
      fetchBattles();
    }
  }, [selectedCharacterId]);

  const handleSelectCharacter = (id: string) => {
    const char = slotInfo?.characters.find((c) => c.id === id);
    setSelectedCharacterId(id);
    // A completed character becomes the one you're "playing as" everywhere.
    if (char && char.first_game_access_completed) {
      setActive(id);
      setView('dashboard');
    } else {
      setView('setup');
    }
  };

  const handleCreateNew = (slot: number) => {
    setCreateSlot(slot);
    setView('create');
  };

  const handlePurchaseSlot = (slot: number) => {
    if (slotInfo?.slotPrices[slot]) {
      setPurchaseModal({ slot, price: slotInfo.slotPrices[slot] });
    }
  };

  const handleCharacterCreated = () => {
    setView('dashboard');
    fetchSlotInfo().then(() => {
      // Select the newly created character
      if (slotInfo) {
        const newChar = slotInfo.characters.find((c) => c.slot_number === createSlot);
        if (newChar) {
          setSelectedCharacterId(newChar.id);
        }
      }
    });
  };

  const handleSetupComplete = () => {
    setView('dashboard');
    fetchSlotInfo();
    if (selectedCharacterId) {
      fetchCharacter(selectedCharacterId);
    }
  };

  const handleHeal = async (charId: string) => {
    try {
      await apiClient.post(`/storm8/hospital/heal?character_id=${encodeURIComponent(charId)}`, {});
      await fetchCharacter(charId);
    } catch (err: any) {
      setError(err.message || 'Failed to heal');
    }
  };

  const handleSetDefense = async (charId: string) => {
    if (!charId) return;
    try {
      await apiClient.post('/game/defense-character', { characterId: charId });
      await refreshUser();
    } catch (err: any) {
      setError(err.message || 'Failed to set defender');
    }
  };

  const handleRespec = async (charId: string) => {
    if (!confirm('Reset all stat points? Your character returns to base stats and every point is refunded to re-allocate.')) {
      return;
    }
    try {
      await apiClient.post('/game/character/respec', { characterId: charId });
      await fetchCharacter(charId);
    } catch (err: any) {
      setError(err.message || 'Failed to reset points');
    }
  };

  if (loading && !slotInfo) return <div className="neon-text">Loading...</div>;
  if (error) return <div className="text-shade-red-600">Error: {error}</div>;

  // Create new character view
  if (view === 'create') {
    return (
      <div>
        <CreateCharacterForm
          slotNumber={createSlot}
          onComplete={handleCharacterCreated}
          onCancel={() => setView('dashboard')}
        />
      </div>
    );
  }

  // Setup incomplete character view
  if (view === 'setup' && selectedCharacterId) {
    return (
      <div>
        <FirstAccessWizard characterId={selectedCharacterId} onSetupComplete={handleSetupComplete} />
      </div>
    );
  }

  // Story mode view
  if (view === 'story') {
    return (
      <div>
        {slotInfo && (
          <CharacterSlotSelector
            slotInfo={slotInfo}
            selectedCharacterId={selectedCharacterId}
            onSelectCharacter={handleSelectCharacter}
            onCreateNew={handleCreateNew}
            onPurchaseSlot={handlePurchaseSlot}
          />
        )}
        <div className="flex gap-2 mb-4">
          <button
            onClick={() => setView('dashboard')}
            className="px-4 py-2 bg-shade-black-800 border border-shade-red-800 text-shade-red-400 rounded hover:border-shade-red-600 transition-all"
          >
            Dashboard
          </button>
          <button
            className="px-4 py-2 bg-shade-black-700 neon-border text-shade-red-500 rounded"
          >
            Story Mode
          </button>
        </div>
        <StoryMode level={character?.level ?? 0} />
      </div>
    );
  }

  // Main dashboard view
  return (
    <div>
      {purchaseModal && (
        <PurchaseSlotModal
          slotNumber={purchaseModal.slot}
          price={purchaseModal.price}
          onSuccess={() => {
            setPurchaseModal(null);
            fetchSlotInfo(); // Refresh slot info after purchase
          }}
          onCancel={() => setPurchaseModal(null)}
        />
      )}

      {slotInfo && (
        <CharacterSlotSelector
          slotInfo={slotInfo}
          selectedCharacterId={selectedCharacterId}
          onSelectCharacter={handleSelectCharacter}
          onCreateNew={handleCreateNew}
          onPurchaseSlot={handlePurchaseSlot}
        />
      )}

      <div className="flex gap-2 mb-4">
        <button
          className="px-4 py-2 rounded-lg font-bold bg-gradient-to-r from-shade-red-700 to-shade-red-500 text-white shadow-lg shadow-shade-red-900/40"
        >
          Dashboard
        </button>
        <Link
          to="/shade/profile"
          className="px-4 py-2 rounded-lg bg-shade-black-800 border border-shade-red-800/60 text-shade-red-300 hover:border-fuchsia-500/60 hover:text-fuchsia-300 transition-all"
        >
          Gamer Profile
        </Link>
        <button
          onClick={() => setView('story')}
          className="px-4 py-2 rounded-lg bg-shade-black-800 border border-shade-red-800/60 text-shade-red-300 hover:border-amber-500/60 hover:text-amber-300 transition-all"
        >
          Story Mode
        </button>
      </div>

      {/* Defense character: who gets challenged when someone attacks you */}
      {myChars.length > 0 && (
        <div className="mb-4 p-3 rounded-xl bg-gradient-to-r from-sky-950/40 to-shade-black-900 border border-sky-800/40 flex flex-col sm:flex-row sm:items-center gap-2">
          <span className="text-sm text-sky-200">🛡️ Defending character:</span>
          <select
            value={user?.defense_character_id ?? ''}
            onChange={(e) => handleSetDefense(e.target.value)}
            className="p-2 rounded bg-shade-black-700 border border-sky-700/50 text-shade-red-100 text-sm"
          >
            <option value="" disabled>Choose a defender…</option>
            {myChars.map((ch: any) => (
              <option key={ch.id} value={ch.id}>{ch.gamertag} (Lv.{ch.level} {ch.class})</option>
            ))}
          </select>
          <span className="text-xs text-sky-300/70">This character is challenged when another player attacks you.</span>
        </div>
      )}

      {character && character.first_game_access_completed ? (
        <>
          <div className="flex items-center gap-4 mb-4">
            <Link
              to="/shade/profile"
              className="w-14 h-14 rounded-full overflow-hidden silhouette-avatar breathing-glow flex items-center justify-center shrink-0"
              title="View gamer profile"
            >
              {/* The character you are playing as, not the account — so it
                  changes when you switch characters. */}
              {character.avatar_url ? (
                <img src={character.avatar_url} alt={`${character.gamertag} avatar`} className="w-full h-full object-cover" />
              ) : (
                <span className="text-xl neon-text">{character.gamertag?.charAt(0).toUpperCase()}</span>
              )}
            </Link>
            <h1 className="text-2xl font-bold neon-text">Welcome, {character.gamertag}!</h1>
          </div>

          <BankPanel characterId={character.id} gamertag={character.gamertag} onChange={() => fetchCharacter(character.id)} />
          {character.unspent_stat_points > 0 && (
            <AllocatePointsForm
              character={character}
              onAllocationComplete={() => { fetchCharacter(character.id); refreshBreakdowns(); }}
            />
          )}

          {/* Hospital — heal battle health for currency */}
          <div className="mt-6 p-5 rounded-xl bg-gradient-to-br from-emerald-950/40 to-shade-black-900 border border-emerald-800/40">
            <div className="flex items-center justify-between mb-2">
              <h2 className="text-xl font-bold text-emerald-300">🏥 Hospital</h2>
              <span className="text-sm text-shade-red-200">
                {(character.current_health ?? 0).toLocaleString()} / {(character.max_health ?? 0).toLocaleString()} HP
              </span>
            </div>
            <div className="w-full bg-shade-black-900 rounded-full h-3 neon-border overflow-hidden mb-3">
              <div
                className="bg-emerald-500 h-3 rounded-full transition-all"
                style={{ width: `${Math.max(0, Math.min(100, ((character.current_health ?? 0) / (character.max_health || 1)) * 100))}%` }}
              />
            </div>
            {character.current_health >= character.max_health ? (
              <p className="text-sm text-emerald-300">At full health. Health also regenerates over time.</p>
            ) : (
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-shade-red-300">
                  Full heal cost: <span className="text-shade-red-100 font-bold">{((character.max_health - character.current_health) * 10).toLocaleString()}</span> currency
                  <span className="text-shade-red-400"> (you have {(character.unbanked_currency ?? 0).toLocaleString()})</span>
                </span>
                <button
                  onClick={() => handleHeal(character.id)}
                  className="px-4 py-2 rounded-lg font-bold bg-gradient-to-r from-emerald-700 to-emerald-500 text-white hover:from-emerald-600 hover:to-emerald-400 transition-all shadow-lg shadow-emerald-900/40"
                >
                  Heal to Full
                </button>
              </div>
            )}
          </div>

          <div className="mt-6 space-y-4">
            <div className="p-5 rounded-xl bg-gradient-to-br from-shade-black-800 via-shade-black-900 to-black border border-shade-red-800/60 shadow-[0_0_25px_rgba(255,42,42,0.12)]">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-xl font-bold neon-text">Stats</h2>
                <span className="text-xs px-2 py-1 rounded-full bg-shade-red-900/40 text-shade-red-200 border border-shade-red-700/50 capitalize">{character.class} • Lv.{character.level}</span>
              </div>
              <p className="text-xs text-shade-red-400 mb-3">{character.xp.toLocaleString()} XP</p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {[
                  // Totals come from the breakdown: equipment attack, defence
                  // and speed are applied in battle and never stored on the
                  // character, so the raw columns lag behind what was bought.
                  { label: 'HP', val: statOf('HP', character.hp), extra: abilityOf('HP'), bonusExtra: bonusOf('HP'), accent: 'from-emerald-600/30 to-emerald-900/10 text-emerald-300' },
                  { label: 'ATK', val: statOf('ATK', character.atk), extra: abilityOf('ATK'), bonusExtra: bonusOf('ATK'), accent: 'from-rose-600/30 to-rose-900/10 text-rose-300' },
                  { label: 'DEF', val: statOf('DEF', character.def), extra: abilityOf('DEF'), bonusExtra: bonusOf('DEF'), accent: 'from-sky-600/30 to-sky-900/10 text-sky-300' },
                  { label: 'SPD', val: statOf('SPD', character.spd), extra: abilityOf('SPD'), bonusExtra: bonusOf('SPD'), accent: 'from-amber-600/30 to-amber-900/10 text-amber-300' },
                ].map((s) => (
                  <div key={s.label} className={`rounded-lg p-3 bg-gradient-to-br ${s.accent} border border-white/10`}>
                    <div className="text-[10px] uppercase tracking-wider opacity-80">{s.label}</div>
                    <div className="text-lg font-bold">{s.val.toLocaleString()}</div>
                    {s.extra > 0 && <div className="text-[10px] text-amber-300">+{s.extra.toLocaleString()} abilities</div>}
                    {s.bonusExtra > 0 && <div className="text-[10px] text-fuchsia-300">+{s.bonusExtra.toLocaleString()} max-level</div>}
                  </div>
                ))}
              </div>
              <p className="text-shade-red-200 mt-3 text-sm">
                Unspent points: <span className="font-bold text-shade-red-100">{character.unspent_stat_points.toLocaleString()}</span>
              </p>
              <button
                onClick={() => handleRespec(character.id)}
                className="mt-3 w-full bg-shade-black-950 border border-shade-red-700/60 text-shade-red-300 hover:bg-shade-red-900/30 hover:text-shade-red-100 transition-all px-3 py-2 rounded-lg text-sm font-bold"
              >
                ↺ Reset Points
              </button>
            </div>
            <div className="p-5 rounded-xl bg-gradient-to-br from-shade-black-800 via-shade-black-900 to-black border border-shade-red-800/60">
              <h2 className="text-xl font-bold neon-text mb-3">Trophies</h2>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {[
                  { label: 'Wins', val: character.wins, c: 'text-emerald-300' },
                  { label: 'Losses', val: character.losses, c: 'text-shade-red-300' },
                  { label: 'Kills', val: character.kills, c: 'text-fuchsia-300' },
                  { label: 'Deaths', val: character.deaths, c: 'text-sky-300' },
                ].map((s) => (
                  <div key={s.label} className="rounded-lg p-3 bg-shade-black-950/60 border border-white/10">
                    <div className="text-[10px] uppercase tracking-wider text-shade-red-400">{s.label}</div>
                    <div className={`text-lg font-bold ${s.c}`}>{s.val ?? 0}</div>
                  </div>
                ))}
              </div>
            </div>
            <div className="p-5 rounded-xl col-span-2 bg-gradient-to-br from-shade-black-800 via-shade-black-900 to-black border border-shade-red-800/60">
              <h2 className="text-xl font-bold neon-text">Active Battles</h2>
              <div className="space-y-2 mt-2">
                {battles.length > 0 ? (
                  battles.map((b) => (
                    <Link
                      to={`/shade/battles/${b.id}`}
                      key={b.id}
                      className="block p-2 bg-shade-black-600 neon-border hover:neon-glow transition-all rounded"
                    >
                      <p className="text-shade-red-100">
                        vs.{' '}
                        {b.defender_char_id === character.id
                          ? b.attacker_char_id
                          : b.defender_char_id}
                      </p>
                      <p className="text-sm text-shade-black-400">Status: {b.state}</p>
                    </Link>
                  ))
                ) : (
                  <p className="text-shade-red-100">No active battles.</p>
                )}
              </div>
            </div>
          </div>
        </>
      ) : (
        <div className="text-center p-8 rounded-xl bg-gradient-to-br from-shade-black-800 to-black border border-shade-red-800/50">
          <p className="text-shade-red-300">Select a character or create a new one to begin.</p>
        </div>
      )}
    </div>
  );
}
