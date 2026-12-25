/**
 * FLIXO Auto-Updater — Fetches fresh TMDB data every 6 hours into data.json
 * Zero npm dependencies (uses Node.js 20+ built-in fetch).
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
  const genres = (raw.genre_ids || []).map((id) => GENRE_MAP[id]).filter(Boolean).slice(0, 3);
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

async function fetchPages(endpoint, pages, type) {
  const sep = endpoint.includes("?") ? "&" : "?";
  const seen = new Set();
  const list = [];
  for (let p = 1; p <= pages; p++) {
    const url = `https://api.themoviedb.org/3/${endpoint}${sep}api_key=${encodeURIComponent(API_KEY)}&language=en-US&page=${p}`;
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
  }
  return list;
}

async function main() {
  console.log("Fetching latest TMDB catalog for FLIXO...");
  const [
    trending,
    now_playing,
    popular,
    top_rated,
    new_releases,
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
    fetchPages("tv/popular", 3, "tv"),
    fetchPages("tv/top_rated", 3, "tv"),
    fetchPages("discover/movie?with_genres=28,878&sort_by=popularity.desc", 3, "movie"),
    fetchPages("discover/movie?with_genres=16,10751&sort_by=popularity.desc", 3, "movie")
  ]);

  const payload = {
    updated_at: new Date().toISOString(),
    source: "TMDB",
    trending,
    now_playing,
    popular,
    top_rated,
    new_releases,
    tv_popular,
    tv_top_rated,
    action_scifi,
    animation
  };

  fs.writeFileSync("data.json", JSON.stringify(payload));
  console.log(
    `Done! Saved data.json (${(fs.statSync("data.json").size / 1024).toFixed(1)} KB) — ` +
    `Trending:${trending.length}, NowPlaying:${now_playing.length}, Popular:${popular.length}, ` +
    `TopRated:${top_rated.length}, New:${new_releases.length}, TV:${tv_popular.length}`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
