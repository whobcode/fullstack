import { Link } from "react-router-dom";
import { useState } from "react";
import { useAuth } from "../lib/AuthContext";
import { apiClient } from "../lib/api";

export default function ShadeIndexPage() {
  const { isAuthenticated, user, refreshUser } = useAuth();
  const [shadeAvatar, setShadeAvatar] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const generateShadeAvatar = async () => {
    setIsGenerating(true);
    setError(null);
    setSaved(false);

    try {
      const result = await apiClient.post<{ image: string; url?: string; success: boolean }>("/ai/shade-avatar", {});
      if (result.image) {
        setShadeAvatar(result.image);
      }
      if (result.url) {
        // Persisted server-side; refresh context so it shows across the game.
        setSaved(true);
        await refreshUser();
      }
    } catch (err: any) {
      setError(err?.message || "Failed to generate shade avatar");
    } finally {
      setIsGenerating(false);
    }
  };

  // Determine what to show in the avatar circle
  const getAvatarContent = () => {
    // Freshly generated this session, or previously saved shade avatar.
    const shadeSrc = shadeAvatar || user?.shade_avatar_url;
    if (shadeSrc) {
      return (
        <img
          src={shadeSrc}
          alt="Your Shade"
          className="w-full h-full object-cover rounded-full"
        />
      );
    }
    if (isAuthenticated && user?.avatar_url) {
      return (
        <img
          src={user.avatar_url}
          alt="Profile"
          className="w-full h-full object-cover rounded-full opacity-50 grayscale"
        />
      );
    }
    // Default: show favicon
    return (
      <img
        src="/favicon.ico"
        alt="Shade"
        className="w-full h-full object-contain p-2"
      />
    );
  };

  return (
    <main className="min-h-screen flex flex-col items-center justify-center p-4">
      <div className="text-center max-w-2xl">
        {/* Neon Silhouette Logo Area */}
        <div className="mb-8">
          <h1 className="text-7xl font-bold neon-text-strong neon-pulse tracking-wider mb-4">
            .shade
          </h1>
          <div className="w-32 h-32 mx-auto silhouette-avatar rounded-full breathing-glow mb-6 overflow-hidden flex items-center justify-center">
            {isGenerating ? (
              <div className="text-shade-red-500 text-xs animate-pulse">Generating...</div>
            ) : (
              getAvatarContent()
            )}
          </div>

          {/* Avatar generation button for authenticated users */}
          {isAuthenticated && (
            <div className="flex gap-2 justify-center mb-4">
              <button
                onClick={generateShadeAvatar}
                disabled={isGenerating}
                className="text-xs px-3 py-1 bg-shade-black-800 neon-border text-shade-red-400 rounded hover:neon-glow transition-all disabled:opacity-50"
              >
                {user?.shade_avatar_url || shadeAvatar ? "Regenerate Shade Avatar" : "Generate Shade Avatar"}
              </button>
            </div>
          )}

          {saved && (
            <p className="text-xs text-shade-red-400 mb-4">Saved to your profile ✓</p>
          )}

          {error && (
            <p className="text-xs text-shade-red-500 mb-4">{error}</p>
          )}
        </div>

        {/* Slogan */}
        <p className="text-2xl text-shade-red-300 neon-flicker mb-8 font-light tracking-wide">
          Everyone has a shadow, this is where yours live.
        </p>

        {/* Action Buttons */}
        <div className="space-y-4">
          {isAuthenticated ? (
            <>
              <p className="text-shade-red-200 mb-4">
                Welcome back, <span className="neon-text">{user?.username}</span>
              </p>
              <Link
                to="/shade/dashboard"
                className="block w-full max-w-xs mx-auto bg-gradient-to-r from-shade-red-700 via-fuchsia-700 to-shade-red-600 text-white px-8 py-4 rounded-lg font-bold text-lg hover:from-shade-red-600 hover:to-shade-red-500 transition-all shadow-lg shadow-fuchsia-900/40"
              >
                Enter Your Shade
              </Link>
            </>
          ) : (
            <>
              <Link
                to="/shade/login"
                className="block w-full max-w-xs mx-auto bg-gradient-to-r from-shade-red-700 via-fuchsia-700 to-shade-red-600 text-white px-8 py-4 rounded-lg font-bold text-lg hover:from-shade-red-600 hover:to-shade-red-500 transition-all shadow-lg shadow-fuchsia-900/40"
              >
                Login to Enter
              </Link>
              <Link
                to="/shade/signup"
                className="block w-full max-w-xs mx-auto bg-shade-black-800 border border-fuchsia-700/50 text-fuchsia-200 px-8 py-3 rounded-lg hover:border-fuchsia-500 hover:text-fuchsia-100 transition-all"
              >
                Claim Your Shade
              </Link>
            </>
          )}
        </div>

        {/* Back to Social: the social site is cftwit at the apex. This host's "/" now
            redirects into the game, so a relative link would loop back here. */}
        <div className="mt-12">
          <a
            href="https://hwmnbn.me/"
            className="text-shade-red-400 hover:text-shade-red-600 transition-colors text-sm"
          >
            ← Return to Social
          </a>
        </div>
      </div>

      {/* Floating neon particles effect could be added via CSS */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden -z-10">
        <div className="absolute top-1/4 left-1/4 w-2 h-2 bg-shade-red-600 rounded-full neon-pulse opacity-30" />
        <div className="absolute top-3/4 right-1/4 w-1 h-1 bg-shade-red-500 rounded-full neon-flicker opacity-20" />
        <div className="absolute bottom-1/4 left-1/3 w-1.5 h-1.5 bg-shade-red-400 rounded-full breathing-glow opacity-25" />
      </div>
    </main>
  );
}
