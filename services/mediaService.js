const axios = require('axios');
const db = require('../db/database');

const CACHE_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours
const BOOK_FIELDS = 'key,title,author_name,first_publish_year,cover_i,subject';

async function fetchWithCache(cacheKey, url, params = {}) {
  const now = Date.now();
  const cached = db
    .prepare('SELECT response_json, expires_at FROM api_cache WHERE cache_key = ?')
    .get(cacheKey);

  if (cached && cached.expires_at > now) {
    return JSON.parse(cached.response_json);
  }

  const response = await axios.get(url, {
    params,
    timeout: 12000,
    headers: { 'User-Agent': 'PageToScreenApp/1.0' }
  });

  db.prepare(`
    INSERT INTO api_cache (cache_key, response_json, expires_at)
    VALUES (?, ?, ?)
    ON CONFLICT(cache_key) DO UPDATE SET
      response_json = excluded.response_json,
      expires_at = excluded.expires_at
  `).run(cacheKey, JSON.stringify(response.data), now + CACHE_TTL_MS);

  return response.data;
}

function cleanMediaQuery(rawQuery) {
  return (rawQuery || '')
    .replace(/\b(film|films|movie|movies|book|books|series|tv)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isTitleRelevant(bookTitle, adaptationTitle) {
  const stopWords = new Set(['the', 'and', 'for', 'with', 'from', 'into', 'part', 'book']);
  const keywords = bookTitle
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !stopWords.has(w));

  if (keywords.length === 0) return true;
  const target = adaptationTitle.toLowerCase();
  return keywords.some((word) => target.includes(word));
}

const stripHtml = (html) => html.replace(/<[^>]*>/g, '');

// Remove duplicates by id and keep only items that have a poster
function uniqueWithPoster(items, limit) {
  const seen = new Set();
  return items
    .filter((item) => {
      if (!item || !item.poster || seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    })
    .slice(0, limit);
}

// Mappers

function mapBookDoc(doc, coverSize = 'M') {
  return {
    workId: doc.key.replace('/works/', ''),
    title: doc.title,
    author: doc.author_name ? doc.author_name[0] : 'Unknown Author',
    year: doc.first_publish_year || null,
    cover: doc.cover_i ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-${coverSize}.jpg` : null,
    subjects: (doc.subject || []).slice(0, 3)
  };
}

function mapTvShow(show, fallbackSummary) {
  return {
    id: String(show.id),
    type: 'tv',
    title: show.name,
    year: show.premiered ? show.premiered.slice(0, 4) : null,
    poster: show.image ? (show.image.original || show.image.medium) : null,
    genre: show.genres && show.genres.length > 0 ? show.genres.join(', ') : 'TV Series',
    summary: show.summary ? stripHtml(show.summary) : fallbackSummary
  };
}

async function mapWikiMovie(page, id) {
  const title = page.title.replace(/\s*\([^)]*film[^)]*\)/i, '');
  const yearMatch = (page.extract || '').match(/\b(19\d{2}|20[0-2]\d)\b/);

  return {
    id,
    type: 'movie',
    title,
    year: yearMatch ? yearMatch[1] : null,
    poster: page.thumbnail ? page.thumbnail.source : await resolveMoviePoster(title),
    genre: 'Feature Film',
    director: null,
    summary: page.extract || 'No description available.'
  };
}

// Posters

// Fallback poster: IMDb public suggestion CDN, then TVMaze
async function resolveMoviePoster(movieTitle) {
  const clean = movieTitle.replace(/\s*\([^)]*\)/g, '').trim();
  if (!clean) return null;

  try {
    const slug = encodeURIComponent(clean.toLowerCase());
    const data = await fetchWithCache(
      `imdb_poster:${clean.toLowerCase()}`,
      `https://v3.sg.media-imdb.com/suggestion/x/${slug}.json`
    );

    const hit = (data.d || []).find((item) => item.i && item.i.imageUrl);
    if (hit) {
      // Resize Amazon poster
      return hit.i.imageUrl.replace(/\._V1_.*\.jpg$/, '._V1_UX500_.jpg');
    }
  } catch (_) {}

  try {
    const tvData = await fetchWithCache(
      `poster_tv_fallback:${clean.toLowerCase()}`,
      'https://api.tvmaze.com/singlesearch/shows',
      { q: clean }
    );
    if (tvData && tvData.image) {
      return tvData.image.original || tvData.image.medium;
    }
  } catch (_) {}

  return null;
}

// Search

// Books via Open Library
async function searchBooks(query) {
  const cleanQuery = cleanMediaQuery(query);
  if (!cleanQuery) return [];

  try {
    let data = await fetchWithCache(
      `ol_title:${cleanQuery.toLowerCase()}`,
      'https://openlibrary.org/search.json',
      { title: cleanQuery, limit: 8, fields: BOOK_FIELDS }
    );

    // Nothing by title -> general search
    if (!data.docs || data.docs.length === 0) {
      data = await fetchWithCache(
        `ol_search:${cleanQuery.toLowerCase()}`,
        'https://openlibrary.org/search.json',
        { q: cleanQuery, limit: 8, fields: BOOK_FIELDS }
      );
    }

    return (data.docs || [])
      .filter((doc) => doc.key && doc.title)
      .map((doc) => mapBookDoc(doc));
  } catch (err) {
    console.error('Open Library error:', err.message);
    return [];
  }
}

// Movies via Wikipedia MediaWiki API (+ IMDb poster fallback)
async function searchMoviesByTitle(title, limit = 4) {
  const cleanTitle = cleanMediaQuery(title);
  if (!cleanTitle) return [];

  try {
    const cacheKey = `wp_movies_v2:${cleanTitle.toLowerCase()}`;
    const data = await fetchWithCache(
      cacheKey,
      'https://en.wikipedia.org/w/api.php',
      {
        action: 'query',
        generator: 'search',
        gsrsearch: `${cleanTitle} film`,
        gsrlimit: 12,
        prop: 'pageimages|extracts',
        piprop: 'thumbnail',
        pithumbsize: 500,
        exintro: 1,
        explaintext: 1,
        exsentences: 3,
        format: 'json',
        origin: '*'
      }
    );

    const excludedWords = ['soundtrack', 'video game', 'list of', 'magical objects', 'characters in', 'universe of'];
    const pages = Object.values((data.query && data.query.pages) || {})
      .filter((p) => {
        if (!p.title || !p.extract) return false;
        const lowerTitle = p.title.toLowerCase();
        if (excludedWords.some((word) => lowerTitle.includes(word))) return false;

        const isFilmArticle =
          /\bis a \d{4}\b.*film/i.test(p.extract) || p.extract.toLowerCase().includes('directed by');
        return isFilmArticle && isTitleRelevant(cleanTitle, p.title);
      })
      .sort((a, b) => (a.index || 0) - (b.index || 0))
      .slice(0, limit);

    const movies = await Promise.all(pages.map((p) => mapWikiMovie(p, `wp_${p.pageid}`)));

    // Don't keep an empty result in the cache
    if (movies.length === 0) {
      db.prepare('DELETE FROM api_cache WHERE cache_key = ?').run(cacheKey);
    }

    return movies;
  } catch (err) {
    console.error('Wikipedia Movie API error:', err.message);
    return [];
  }
}

// TV series via TVMaze
async function searchTvByTitle(title, limit = 4) {
  const cleanTitle = cleanMediaQuery(title);
  if (!cleanTitle) return [];

  try {
    const data = await fetchWithCache(
      `tvmaze_v3:${cleanTitle.toLowerCase()}`,
      'https://api.tvmaze.com/search/shows',
      { q: cleanTitle }
    );

    return (data || [])
      .map((entry) => entry.show)
      .filter((show) => show && show.id && show.name && isTitleRelevant(cleanTitle, show.name))
      .slice(0, limit)
      .map((show) => mapTvShow(show, 'TV series adaptation.'));
  } catch (err) {
    console.error('TVMaze error:', err.message);
    return [];
  }
}

// Movies + TV together
async function searchScreenMedia(query) {
  const cleanQuery = cleanMediaQuery(query);
  if (!cleanQuery) return [];
  const [movies, tvShows] = await Promise.all([
    searchMoviesByTitle(cleanQuery, 4),
    searchTvByTitle(cleanQuery, 4)
  ]);
  return [...movies, ...tvShows];
}

// Detail pages

// Book details + matching movie & TV adaptations
async function getWorkWithAdaptations(workId) {
  const safeId = workId.replace(/[^a-zA-Z0-9]/g, '');
  const workData = await fetchWithCache(
    `ol_work:${safeId}`,
    `https://openlibrary.org/works/${safeId}.json`
  );

  const title = workData.title || 'Untitled Work';
  let description = 'No description available for this book.';
  if (typeof workData.description === 'string') {
    description = workData.description;
  } else if (workData.description && workData.description.value) {
    description = workData.description.value;
  }

  let author = 'Unknown Author';
  if (workData.authors && workData.authors.length > 0 && workData.authors[0].author) {
    const authorKey = workData.authors[0].author.key;
    try {
      const authorData = await fetchWithCache(
        `ol_author:${authorKey}`,
        `https://openlibrary.org${authorKey}.json`
      );
      if (authorData.name) author = authorData.name;
    } catch (_) {}
  }

  const coverId = workData.covers && workData.covers.length > 0 ? workData.covers[0] : null;
  const book = {
    workId: safeId,
    title,
    author,
    description: description.slice(0, 900),
    year: workData.first_publish_date || null,
    cover: coverId ? `https://covers.openlibrary.org/b/id/${coverId}-L.jpg` : null,
    subjects: (workData.subjects || []).slice(0, 5)
  };

  const candidates = [
    title,
    title.split(/[:\-]/)[0].trim(),
    title.split(/\s+/).slice(0, 2).join(' ').trim()
  ];
  let adaptations = [];
  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    if (i > 0 && (candidate.length < 3 || candidate === title)) continue;
    adaptations = await searchScreenMedia(candidate);
    if (adaptations.length > 0) break;
  }

  return { book, adaptations };
}

// Movie / TV details + matching source books
async function getAdaptationDetails(type, id) {
  const safeId = id.replace(/[^a-zA-Z0-9_]/g, '');
  let media;

  if (type === 'tv') {
    const show = await fetchWithCache(
      `tvmaze_show:${safeId}`,
      `https://api.tvmaze.com/shows/${safeId}`
    );
    media = { workId: `tv_${safeId}`, ...mapTvShow(show, 'No description available.'), id: safeId };
  } else if (type === 'movie') {
    const pageId = safeId.replace('wp_', '');
    const data = await fetchWithCache(
      `wp_movie_detail:${pageId}`,
      'https://en.wikipedia.org/w/api.php',
      {
        action: 'query',
        pageids: pageId,
        prop: 'pageimages|extracts',
        piprop: 'thumbnail',
        pithumbsize: 600,
        exintro: 1,
        explaintext: 1,
        format: 'json',
        origin: '*'
      }
    );
    const page = data.query && data.query.pages && data.query.pages[pageId];
    if (!page || page.missing !== undefined) throw new Error('Movie not found');

    media = { workId: `movie_${safeId}`, ...(await mapWikiMovie(page, safeId)) };
  } else {
    throw new Error('Unsupported media type');
  }

  const relatedBooks = (await searchBooks(media.title)).slice(0, 4);
  return { media, relatedBooks };
}

// Catalog

// Popular adapted books via Open Library's "film adaptations" subject
async function getAdaptedBooksPool(limit = 16) {
  const data = await fetchWithCache(
    `ol_adapted_pool:${limit}`,
    'https://openlibrary.org/search.json',
    {
      q: 'subject:"film adaptations"',
      sort: 'editions',
      limit,
      fields: BOOK_FIELDS
    }
  );

  return (data.docs || [])
    .filter((doc) => doc.key && doc.title && doc.cover_i)
    .map((doc) => mapBookDoc(doc));
}

async function getScreenCatalogFromAdaptedBooks(searchFn) {
  const adaptedBooks = await getAdaptedBooksPool(10);
  const lists = await Promise.all(adaptedBooks.slice(0, 8).map((b) => searchFn(b.title, 2)));
  return uniqueWithPoster(lists.flat(), 16);
}

async function getCatalogByCategory(category, customQuery = '') {
  const queryTerm = customQuery.trim();

  if (category === 'books') {
    return queryTerm ? searchBooks(queryTerm) : getAdaptedBooksPool(24);
  }
  if (category === 'movies') {
    return queryTerm
      ? searchMoviesByTitle(queryTerm, 16)
      : getScreenCatalogFromAdaptedBooks(searchMoviesByTitle);
  }
  if (category === 'tv') {
    return queryTerm
      ? searchTvByTitle(queryTerm, 16)
      : getScreenCatalogFromAdaptedBooks(searchTvByTitle);
  }
  return [];
}

module.exports = {
  searchBooks,
  searchMoviesByTitle,
  searchTvByTitle,
  getCatalogByCategory,
  getWorkWithAdaptations,
  getAdaptationDetails
};
