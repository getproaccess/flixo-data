/**
 * FLIXO Auto-Updater v4 — Fetches fresh TMDB Movies, Upcoming, TV Shows,
 * Official YouTube Trailers + Full Credits (Director, Stars, Top Cast)
 * every 6 hours into data.json. Zero npm dependencies (Node.js 20+ fetch).
 */
import fs from "node:fs";

const API_KEY = process.env.TMDB_API_KEY;
if (!API_KEY) {
  console.error("ERROR: Missing TMDB_API_KEY environment variable.");
  process.exit(1);
}

const GENRE_MAP = {
  28: "Action", 12: "Adventure", 16: "Animation", 35: "Comedy", 80: "Crime",
  99: "Documentary", 18: "Drama", 10751: "Family", 14: "Fantasy", 36: "History",
  27: "Horror", 10402: "Music", 9648: "Mystery", 10749: "Romance", 878: "Sci-Fi",
  10770: "TV Movie", 53: "Thriller", 10752: "War", 37: "Western",
  10759: "Action & Adventure", 10762: "Kids", 10763: "News", 10764: "Reality",
  10765: "Sci-Fi & Fantasy", 10766: "Soap", 10767: "Talk", 10768: "War & Politics"
};

function cleanItem(raw, type) {
  const dateStr = raw.release_date || raw.first_air_date || "";
  const year = dateStr ? dateStr.slice(0, 4) : "2026";
  const genres = (raw.genre_ids || []).map((id) => GENRE_MAP[id]).filter(Boolean).slice(0, 4);
  return {
    id: raw.id,
    media_type: type,
    title: raw.title || raw.name || "Untitled",
    year,
    release_date: dateStr,
    vote_average: Number((raw.vote_average || 0).toFixed(1)),
    vote_count: raw.vote_count || 0,
    genres: genres.length ? genres : [type === "tv" ? "Series" : "Cinema"],
    overview: (raw.overview || "").trim(),
    poster_path: raw.poster_path || "",
    backdrop_path: raw.backdrop_path || "",
    original_language: raw.original_language || "en"
  };
}

function pickBestTrailerKey(videosObj) {
  const list = (videosObj && Array.isArray(videosObj.results)) ? videosObj.results : [];
  const yt = list.filter((v) => v && v.site === "YouTube" && v.key);
  if (!yt.length) return "";
  const best =
    yt.find((v) => v.type === "Trailer" && v.official) ||
    yt.find((v) => v.type === "Trailer") ||
    yt.find((v) => v.type === "Teaser" && v.official) ||
    yt.find((v) => v.type === "Teaser") ||
    yt.find((v) => v.type === "Clip") ||
    yt[0];
  return best ? String(best.key) : "";
}

async function fetchPages(endpoint, pages, type) {
  const sep = endpoint.includes("?") ? "&" : "?";
  const seen = new Set();
  const list = [];
  for (let p = 1; p <= pages; p++) {
    const url = `https://api.themoviedb.org/3/${endpoint}${sep}api_key=${encodeURIComponent(API_KEY)}&language=en-US&page=${p}`;
    try {
      const res = await fetch(url);
      if (!res.ok) {
        console.warn(`Warning: ${endpoint} page ${p} returned ${res.status}`);
        continue;
      }
      const data = await res.json();
      for (const item of data.results || []) {
        if (!item.poster_path) continue;
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        list.push(cleanItem(item, type));
      }
    } catch (err) {
      console.warn(`Fetch error for ${endpoint} page ${p}:`, err.message);
    }
  }
  return list;
}

async function fetchDetailsForItem(type, id) {
  try {
    const url = `https://api.themoviedb.org/3/${type}/${id}?api_key=${encodeURIComponent(API_KEY)}&language=en-US&append_to_response=credits,videos`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const d = await res.json();
    const trailerKey = pickBestTrailerKey(d.videos);
    const crew = (d.credits && d.credits.crew) || [];
    const rawCast = (d.credits && d.credits.cast) || [];

    let directors = [];
    if (type === "tv") {
      const creators = (d.created_by || []).map((c) => c.name).filter(Boolean);
      const crewDirs = crew
        .filter((c) => c.job === "Director" || c.job === "Executive Producer")
        .map((c) => c.name)
        .filter(Boolean);
      directors = [...new Set([...creators, ...crewDirs])].slice(0, 2);
    } else {
      directors = [...new Set(crew.filter((c) => c.job === "Director").map((c) => c.name).filter(Boolean))].slice(0, 2);
    }

    const stars = rawCast.slice(0, 5).map((a) => a.name).filter(Boolean);
    const cast = rawCast.slice(0, 10).map((a) => ({
      n: a.name || "",
      r: a.character || "",
      p: a.profile_path || ""
    })).filter((a) => a.n);

    return {
      d: directors.join(", "),
      s: stars,
      c: cast,
      t: trailerKey
    };
  } catch (e) {
    return null;
  }
}

async function fetchAllCreditsAndTrailers(allLists) {
  const uniqueMap = new Map();
  for (const list of allLists) {
    for (const item of list) {
      const key = `${item.media_type}_${item.id}`;
      if (!uniqueMap.has(key)) {
        uniqueMap.set(key, { type: item.media_type, id: item.id, key });
      }
    }
  }

  const entries = Array.from(uniqueMap.values());
  console.log(`Fetching credits & official trailers for ${entries.length} unique titles...`);

  const creditsMap = {};
  const BATCH_SIZE = 15;
  for (let i = 0; i < entries.length; i += BATCH_SIZE) {
    const batch = entries.slice(i, i + BATCH_SIZE);
    const results = await Promise.all(
      batch.map(async (entry) => {
        const info = await fetchDetailsForItem(entry.type, entry.id);
        return { key: entry.key, info };
      })
    );
    for (const r of results) {
      if (r.info && (r.info.d || (r.info.s && r.info.s.length) || (r.info.c && r.info.c.length) || r.info.t)) {
        creditsMap[r.key] = r.info;
      }
    }
    if (i + BATCH_SIZE < entries.length) {
      await new Promise((resolve) => setTimeout(resolve, 90));
    }
  }
  return creditsMap;
}

async function main() {
  console.log("Fetching latest TMDB catalog + trailers for FLIXO v4...");
  const today = new Date().toISOString().slice(0, 10);

  const [
    trending,
    now_playing,
    popular,
    top_rated,
    upcomingRaw,
    newReleasesRaw,
    tv_popular,
    tv_top_rated,
    action_scifi,
    animation
  ] = await Promise.all([
    fetchPages("trending/movie/week", 2, "movie"),
    fetchPages("movie/now_playing", 3, "movie"),
    fetchPages("movie/popular", 4, "movie"),
    fetchPages("movie/top_rated", 4, "movie"),
    fetchPages("movie/upcoming", 3, "movie"),
    fetchPages(`discover/movie?sort_by=primary_release_date.desc&vote_count.gte=20&primary_release_date.lte=${today}`, 3, "movie"),
    fetchPages("tv/popular", 3, "tv"),
    fetchPages("tv/top_rated", 3, "tv"),
    fetchPages("discover/movie?with_genres=28,878&sort_by=popularity.desc", 3, "movie"),
    fetchPages("discover/movie?with_genres=16,10751&sort_by=popularity.desc", 3, "movie")
  ]);

  const futureUpcoming = upcomingRaw.filter((m) => m.release_date && m.release_date >= today);
  const upcomingMerged = [];
  const upSeen = new Set();
  for (const item of [...futureUpcoming, ...upcomingRaw, ...newReleasesRaw, ...now_playing]) {
    if (!upSeen.has(item.id)) {
      upSeen.add(item.id);
      upcomingMerged.push(item);
    }
    if (upcomingMerged.length >= 60) break;
  }

  const new_releases = newReleasesRaw.length >= 15 ? newReleasesRaw : now_playing;

  const credits = await fetchAllCreditsAndTrailers([
    trending,
    now_playing,
    popular,
    top_rated,
    upcomingMerged,
    new_releases,
    tv_popular,
    tv_top_rated,
    action_scifi,
    animation
  ]);

  const trailerCount = Object.values(credits).filter((c) => c && c.t).length;

  const payload = {
    updated_at: new Date().toISOString(),
    source: "TMDB",
    trending,
    now_playing,
    popular,
    top_rated,
    new_releases,
    upcoming: upcomingMerged,
    tv_popular,
    tv_top_rated,
    action_scifi,
    animation,
    credits
  };

  fs.writeFileSync("data.json", JSON.stringify(payload));
  const kb = (fs.statSync("data.json").size / 1024).toFixed(1);
  console.log(
    `Done! Saved data.json (${kb} KB) — ` +
    `Trending:${trending.length}, NowPlaying:${now_playing.length}, Popular:${popular.length}, ` +
    `TopRated:${top_rated.length}, New:${new_releases.length}, Upcoming:${upcomingMerged.length}, ` +
    `TV:${tv_popular.length}, Credits:${Object.keys(credits).length}, Trailers:${trailerCount}`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
