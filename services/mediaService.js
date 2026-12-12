const axios = require('axios');
const db = require('../db/database');

const CACHE_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours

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

// Helper: fetch official movie poster via IMDb public suggestion CDN (no API key, global access)
async function resolveMoviePoster(movieTitle) {
  const clean = movieTitle.replace(/\s*\([^)]*\)/g, '').trim();
  if (!clean) return null;

  try {
    const slug = encodeURIComponent(clean.toLowerCase());
    const data = await fetchWithCache(
      `imdb_poster:${clean.toLowerCase()}`,
      `https://v3.sg.media-imdb.com/suggestion/x/${slug}.json`
    );

    const items = data.d || [];
    const hit = items.find((item) => item.i && item.i.imageUrl);
    if (hit) {
      // Resize Amazon poster URL to crisp 500px width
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

// 1. Search books via Open Library API
async function searchBooks(query) {
  const cleanQuery = cleanMediaQuery(query);
  if (!cleanQuery) return [];

  const fields = 'key,title,author_name,first_publish_year,cover_i,subject';

  try {
    // Поиск по title работает в разы быстрее для популярных франшиз вроде Harry Potter
    let data = await fetchWithCache(
      `ol_title:${cleanQuery.toLowerCase()}`,
      'https://openlibrary.org/search.json',
      { title: cleanQuery, limit: 8, fields }
    );

    // Если по точному названию пусто (например, искали по автору), пробуем общий поиск q
    if (!data.docs || data.docs.length === 0) {
      data = await fetchWithCache(
        `ol_search:${cleanQuery.toLowerCase()}`,
        'https://openlibrary.org/search.json',
        { q: cleanQuery, limit: 8, fields }
      );
    }

    return (data.docs || [])
      .filter((doc) => doc.key && doc.title)
      .map((doc) => ({
        workId: doc.key.replace('/works/', ''),
        title: doc.title,
        author: doc.author_name ? doc.author_name[0] : 'Unknown Author',
        year: doc.first_publish_year || null,
        cover: doc.cover_i
          ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-M.jpg`
          : null,
        subjects: (doc.subject || []).slice(0, 3)
      }));
  } catch (err) {
    console.error('Open Library error:', err.message);
    return [];
  }
}

// 2. Search movies via Wikipedia MediaWiki API + IMDb CDN poster resolver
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

    const pages = Object.values((data.query && data.query.pages) || {});
    const filteredPages = pages
      .filter((p) => {
        if (!p.title || !p.extract) return false;
        const lowerTitle = p.title.toLowerCase();
        const lowerExtract = p.extract.toLowerCase();
        const excludedPrefixes = ['soundtrack', 'video game', 'list of', 'magical objects', 'characters in', 'universe of'];
        if (excludedPrefixes.some((word) => lowerTitle.includes(word))) {
          return false;
        }
        // Check that the article actually describes a film (e.g. "is a 2004 ... film" or "directed by")
        const isFilmArticle = /\bis a \d{4}\b.*film/i.test(p.extract) || lowerExtract.includes('directed by');
        return isFilmArticle && isTitleRelevant(cleanTitle, p.title);
      })
      .sort((a, b) => (a.index || 0) - (b.index || 0))
      .slice(0, limit);

    const movies = await Promise.all(
      filteredPages.map(async (p) => {
        const cleanMovieTitle = p.title.replace(/\s*\([^)]*film[^)]*\)/i, '');
        const yearMatch = p.extract.match(/\b(19\d{2}|20[0-2]\d)\b/);
        const poster = p.thumbnail
          ? p.thumbnail.source
          : await resolveMoviePoster(cleanMovieTitle);

        return {
          id: `wp_${p.pageid}`,
          type: 'movie',
          title: cleanMovieTitle,
          year: yearMatch ? yearMatch[1] : null,
          poster,
          genre: 'Feature Film',
          director: null,
          summary: p.extract
        };
      })
    );

    if (movies.length === 0) {
      db.prepare('DELETE FROM api_cache WHERE cache_key = ?').run(cacheKey);
    }

    return movies;
  } catch (err) {
    console.error('Wikipedia Movie API error:', err.message);
    return [];
  }
}

// 3. Search TV series via TVMaze API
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
      .map((show) => {
        const cleanSummary = show.summary
          ? show.summary.replace(/<[^>]*>/g, '')
          : 'TV series adaptation.';
        return {
          id: String(show.id),
          type: 'tv',
          title: show.name,
          year: show.premiered ? show.premiered.slice(0, 4) : null,
          poster: show.image ? (show.image.original || show.image.medium) : null,
          genre: (show.genres && show.genres.length > 0) ? show.genres.join(', ') : 'TV Series',
          summary: cleanSummary
        };
      });
  } catch (err) {
    console.error('TVMaze error:', err.message);
    return [];
  }
}

// Combined screen search (movies + TV)
async function searchScreenMedia(query) {
  const cleanQuery = cleanMediaQuery(query);
  if (!cleanQuery) return [];
  const [movies, tvShows] = await Promise.all([
    searchMoviesByTitle(cleanQuery, 4),
    searchTvByTitle(cleanQuery, 4)
  ]);
  return [...movies, ...tvShows];
}

// 4. Get full book details + matching movie & TV adaptations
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

  let adaptations = await searchScreenMedia(title);

  if (adaptations.length === 0) {
    const mainTitle = title.split(/[:\-]/)[0].trim();
    if (mainTitle.length >= 3 && mainTitle !== title) {
      adaptations = await searchScreenMedia(mainTitle);
    }
  }

  if (adaptations.length === 0) {
    const shortTitle = title.split(/\s+/).slice(0, 2).join(' ').trim();
    if (shortTitle.length >= 3 && shortTitle !== title) {
      adaptations = await searchScreenMedia(shortTitle);
    }
  }

  return { book, adaptations };
}

// 5. Get single movie or TV series details + matching source books
async function getAdaptationDetails(type, id) {
  const safeId = id.replace(/[^a-zA-Z0-9_]/g, '');
  let media = null;

  if (type === 'tv') {
    const show = await fetchWithCache(
      `tvmaze_show:${safeId}`,
      `https://api.tvmaze.com/shows/${safeId}`
    );
    media = {
      workId: `tv_${safeId}`,
      id: safeId,
      type: 'tv',
      title: show.name,
      year: show.premiered ? show.premiered.slice(0, 4) : null,
      poster: show.image ? (show.image.original || show.image.medium) : null,
      genre: (show.genres && show.genres.length > 0) ? show.genres.join(', ') : 'TV Series',
      summary: show.summary ? show.summary.replace(/<[^>]*>/g, '') : 'No description available.'
    };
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

    const cleanMovieTitle = page.title.replace(/\s*\([^)]*film[^)]*\)/i, '');
    const poster = page.thumbnail
      ? page.thumbnail.source
      : await resolveMoviePoster(cleanMovieTitle);
    const yearMatch = (page.extract || '').match(/\b(19\d{2}|20[0-2]\d)\b/);

    media = {
      workId: `movie_${safeId}`,
      id: safeId,
      type: 'movie',
      title: cleanMovieTitle,
      year: yearMatch ? yearMatch[1] : null,
      poster,
      genre: 'Feature Film',
      director: null,
      summary: page.extract || 'No description available.'
    };
  } else {
    throw new Error('Unsupported media type');
  }

  const relatedBooks = (await searchBooks(media.title)).slice(0, 4);
  return { media, relatedBooks };
}

// Fetch adapted books dynamically from Open Library's official "film_adaptations" subject
async function getAdaptedBooksPool(limit = 16) {
  const data = await fetchWithCache(
    `ol_adapted_pool:${limit}`,
    'https://openlibrary.org/search.json',
    {
      q: 'subject:"film adaptations"',
      sort: 'editions',
      limit,
      fields: 'key,title,author_name,first_publish_year,cover_i,subject'
    }
  );

  return (data.docs || [])
    .filter((doc) => doc.key && doc.title && doc.cover_i)
    .map((doc) => ({
      workId: doc.key.replace('/works/', ''),
      title: doc.title,
      author: doc.author_name ? doc.author_name[0] : 'Unknown Author',
      year: doc.first_publish_year || null,
      cover: `https://covers.openlibrary.org/b/id/${doc.cover_i}-M.jpg`,
      subjects: (doc.subject || []).slice(0, 3)
    }));
}

// Dynamic catalog search by category
async function getCatalogByCategory(category, customQuery = '') {
  const queryTerm = customQuery.trim();

  if (category === 'books') {
    if (!queryTerm) return await getAdaptedBooksPool(24);
    return await searchBooks(queryTerm);
  }

  if (category === 'movies') {
    if (queryTerm) return await searchMoviesByTitle(queryTerm, 16);
    const adaptedBooks = await getAdaptedBooksPool(10);
    const movieLists = await Promise.all(
      adaptedBooks.slice(0, 8).map((b) => searchMoviesByTitle(b.title, 2))
    );
    const seen = new Set();
    return movieLists.flat().filter((m) => {
      if (!m || !m.poster || seen.has(m.id)) return false;
      seen.add(m.id);
      return true;
    }).slice(0, 16);
  }

  if (category === 'tv') {
    if (queryTerm) return await searchTvByTitle(queryTerm, 16);
    const adaptedBooks = await getAdaptedBooksPool(10);
    const tvLists = await Promise.all(
      adaptedBooks.slice(0, 8).map((b) => searchTvByTitle(b.title, 2))
    );
    const seen = new Set();
    return tvLists.flat().filter((t) => {
      if (!t || !t.poster || seen.has(t.id)) return false;
      seen.add(t.id);
      return true;
    }).slice(0, 16);
  }

  return [];
}

module.exports = {
  searchBooks,
  searchMoviesByTitle,
  searchTvByTitle,
  searchScreenMedia,
  getAdaptedBooksPool,
  getCatalogByCategory,
  getWorkWithAdaptations,
  getAdaptationDetails
};