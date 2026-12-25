// FLIXO Auto Catalog Sync (Apple iTunes + TVmaze -> data.json)
// Runs on GitHub Actions using built-in Node 20+ fetch (zero dependencies).
import { writeFileSync } from "node:fs";

const hdArt = (u, sz = "600x600") => (u ? String(u).replace(/\d+x\d+bb/g, `${sz}bb`) : "");
const stripHtml = (s) => String(s || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

async function fetchJson(url) {
  const res = await fetch(url, {
    headers: { "User-Agent": "FLIXO-Catalog-Sync/1.0" }
  });
  if (!res.ok) throw new Error(`${res.status} on ${url}`);
  return res.json();
}

function normMovie(x) {
  if (!x || !x.trackId) return null;
  const mins = x.trackTimeMillis ? Math.round(x.trackTimeMillis / 60000) : 0;
  return {
    id: `m_${x.trackId}`,
    rawId: String(x.trackId),
    type: "movie",
    title: x.trackName || "Untitled",
    year: (x.releaseDate || "").slice(0, 4),
    date: (x.releaseDate || "").slice(0, 10),
    poster: hdArt(x.artworkUrl100, "600x600"),
    backdrop: hdArt(x.artworkUrl100, "1200x1200"),
    overview: x.longDescription || x.shortDescription || "Watch this featured title in Full HD on FLIXO.",
    genre: x.primaryGenreName || "Movie",
    genres: x.primaryGenreName ? [x.primaryGenreName] : ["Movie"],
    runtime: mins ? `${mins} min` : "",
    rating: x.contentAdvisoryRating || "HD",
    director: x.artistName || "",
    preview: x.previewUrl || "",
    cast: []
  };
}

function normTV(s) {
  if (!s || !s.id || !s.image) return null;
  return {
    id: `t_${s.id}`,
    rawId: String(s.id),
    type: "tv",
    title: s.name || "Untitled",
    year: (s.premiered || "").slice(0, 4),
    date: s.premiered || "",
    poster: s.image.medium || s.image.original || "",
    backdrop: s.image.original || s.image.medium || "",
    overview: stripHtml(s.summary) || "Stream episodes in HD on FLIXO.",
    genre: (s.genres && s.genres[0]) || "Series",
    genres: s.genres && s.genres.length ? s.genres : ["Series"],
    runtime: (s.averageRuntime || s.runtime) ? `${s.averageRuntime || s.runtime} min/ep` : "",
    rating: s.rating && s.rating.average ? `★ ${Number(s.rating.average).toFixed(1)}` : "HD",
    director: (s.network && s.network.name) || (s.webChannel && s.webChannel.name) || "",
    preview: "",
    cast: []
  };
}

function dedup(list) {
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (!item || !item.id || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

async function fetchTopItunesMovies() {
  try {
    const rss = await fetchJson("https://itunes.apple.com/us/rss/topmovies/limit=40/json");
    const entries = rss?.feed?.entry || [];
    const ids = entries
      .map((e) => e?.id?.attributes?.["im:id"])
      .filter(Boolean);
    if (!ids.length) return [];
    const lookup = await fetchJson(`https://itunes.apple.com/lookup?id=${ids.join(",")}&country=us`);
    return dedup((lookup.results || []).map(normMovie));
  } catch (err) {
    console.warn("Top RSS fallback:", err.message);
    return [];
  }
}

async function searchItunes(term, limit = 25) {
  try {
    const d = await fetchJson(
      `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&media=movie&entity=movie&limit=${limit}&country=us`
    );
    return dedup((d.results || []).map(normMovie));
  } catch (err) {
    console.warn(`iTunes search failed (${term}):`, err.message);
    return [];
  }
}

async function fetchTVShows() {
  try {
    const [p0, p1] = await Promise.all([
      fetchJson("https://api.tvmaze.com/shows?page=0"),
      fetchJson("https://api.tvmaze.com/shows?page=1").catch(() => [])
    ]);
    return [...p0, ...p1]
      .filter((s) => s && s.image && (s.image.medium || s.image.original))
      .sort((a, b) => (b.weight || 0) - (a.weight || 0))
      .slice(0, 80)
      .map(normTV);
  } catch (err) {
    console.warn("TVmaze error:", err.message);
    return [];
  }
}

async function main() {
  console.log("Syncing FLIXO catalog...");
  const [topRss, m2026, m2025, mAction, mSciFi, mComedy, mThriller, tvShows] = await Promise.all([
    fetchTopItunesMovies(),
    searchItunes("2026", 25),
    searchItunes("2025", 25),
    searchItunes("action", 25),
    searchItunes("sci-fi", 20),
    searchItunes("comedy", 20),
    searchItunes("thriller", 20),
    fetchTVShows()
  ]);

  const popular = dedup([...topRss, ...m2026, ...m2025]).slice(0, 48);
  const now_playing = dedup([...m2026, ...m2025, ...topRss]).slice(0, 48);
  const top_rated = dedup([...mAction, ...mSciFi, ...mThriller, ...mComedy]).slice(0, 48);
  const upcoming = dedup([...m2026, ...mSciFi, ...mAction]).slice(0, 48);
  const featured = popular.slice(0, 6);

  const genreSet = new Set();
  for (const item of [...popular, ...now_playing, ...top_rated, ...tvShows]) {
    for (const g of item.genres || []) {
      if (g) genreSet.add(g);
    }
  }

  const catalog = {
    updatedAt: new Date().toISOString(),
    featured,
    popular,
    now_playing,
    top_rated,
    upcoming,
    tv: tvShows,
    genres: [...genreSet].slice(0, 16)
  };

  writeFileSync("data.json", JSON.stringify(catalog));
  console.log(
    `Done! Movies(popular=${popular.length}), TV(${tvShows.length}), Genres(${catalog.genres.length})`
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
