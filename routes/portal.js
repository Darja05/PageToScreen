const express = require('express');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const bcrypt = require('bcrypt');
const db = require('../db/database');
const mediaService = require('../services/mediaService');
const { requireAuth } = require('./auth');

const router = express.Router();

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const AVATAR_DIR = path.join(PUBLIC_DIR, 'uploads', 'avatars');
fs.mkdirSync(AVATAR_DIR, { recursive: true });

const VOTE_CHOICES = ['book', 'screen', 'both_good', 'both_bad'];
const BOOK_STATUSES = ['planned', 'reading', 'completed'];
const SCREEN_STATUSES = ['planned', 'watching', 'completed'];

const uploadAvatar = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, AVATAR_DIR),
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase() || '.jpg';
      cb(null, `user_${req.session.user.id}_${Date.now()}${ext}`);
    }
  }),
  limits: { fileSize: 5 * 1024 * 1024 }, // max 5 MB
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/')) cb(null, true);
    else cb(new Error('Only image files are allowed'));
  }
});

// ---------- Helpers ----------

const sanitizeId = (value) => (value || '').replace(/[^a-zA-Z0-9_]/g, '');
const backTo = (req, fallback = '/') => req.get('Referer') || fallback;
const safeRedirectUrl = (url, fallback) => (url && url.startsWith('/') ? url : fallback);

function render404(res, title, description, canonicalPath) {
  res.status(404).render('404', { title, description, canonicalPath });
}

function removeAvatarFile(avatarUrl) {
  if (!avatarUrl) return;
  const filePath = path.join(PUBLIC_DIR, avatarUrl);
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
}

function getVoteSummary(workId) {
  const rows = db
    .prepare('SELECT choice, COUNT(*) as count FROM votes WHERE work_id = ? GROUP BY choice')
    .all(workId);

  const counts = { book: 0, screen: 0, both_good: 0, both_bad: 0 };
  let total = 0;
  for (const row of rows) {
    counts[row.choice] = row.count;
    total += row.count;
  }

  const percentages = {};
  for (const choice of VOTE_CHOICES) {
    percentages[choice] = total > 0 ? Math.round((counts[choice] / total) * 100) : 0;
  }

  return { total, counts, percentages };
}

function getUserVote(userId, workId) {
  const row = db
    .prepare('SELECT choice FROM votes WHERE user_id = ? AND work_id = ?')
    .get(userId, workId);
  return row ? row.choice : null;
}

function getShelfItem(userId, workId) {
  return db
    .prepare('SELECT * FROM shelf_items WHERE user_id = ? AND work_id = ?')
    .get(userId, workId);
}

function getComments(workId) {
  return db.prepare(`
    SELECT c.id, c.content, c.created_at, c.user_id, u.username, u.avatar_url
    FROM comments c
    JOIN users u ON c.user_id = u.id
    WHERE c.work_id = ?
    ORDER BY c.created_at DESC
  `).all(workId);
}

// "movie_wp_123" / "tv_55" -> page URL of the adaptation; anything else is a book
function workPath(workId) {
  if (workId.startsWith('movie_')) return `/adaptation/movie/${workId.replace('movie_', '')}`;
  if (workId.startsWith('tv_')) return `/adaptation/tv/${workId.replace('tv_', '')}`;
  return `/work/${workId}`;
}

// ---------- Home & catalog ----------

router.get('/', async (req, res) => {
  const query = (req.query.q || '').trim();
  let books = [];
  let movies = [];
  let tvShows = [];
  let searchError = null;

  try {
    if (query) {
      [books, movies, tvShows] = await Promise.all([
        mediaService.searchBooks(query),
        mediaService.searchMoviesByTitle(query, 12),
        mediaService.searchTvByTitle(query, 12)
      ]);
    } else {
      [books, movies, tvShows] = await Promise.all([
        mediaService.getCatalogByCategory('books'),
        mediaService.getCatalogByCategory('movies'),
        mediaService.getCatalogByCategory('tv')
      ]);
    }
  } catch (err) {
    searchError = 'External media catalogs are temporarily unavailable. Please try again.';
  }

  const trendingVotes = db.prepare(`
    SELECT work_id, book_title, COUNT(*) as vote_count
    FROM votes
    GROUP BY work_id, book_title
    ORDER BY vote_count DESC
    LIMIT 6
  `).all();

  res.render('index', {
    title: query
      ? `Search "${query}" — Books, Movies & TV Series | PageToScreen`
      : 'PageToScreen — Compare Books & Their Movie or TV Adaptations',
    description: 'Browse books, movies, and TV series separately or compare original stories with screen adaptations.',
    canonicalPath: query ? `/?q=${encodeURIComponent(query)}` : '/',
    query,
    books,
    movies,
    tvShows,
    searchError,
    trendingVotes
  });
});

const CATALOG_META = {
  books: { title: 'Books Catalog', badge: 'Book', subtitle: 'Original novels and literary works available for adaptation comparison.' },
  movies: { title: 'Movies Catalog', badge: 'Movie', subtitle: 'Feature film adaptations across genres and eras.' },
  tv: { title: 'TV Series Catalog', badge: 'TV Series', subtitle: 'Television series and miniseries adapted from books.' }
};

router.get('/catalog/:category', async (req, res) => {
  const category = req.params.category;
  const meta = CATALOG_META[category];

  if (!meta) return render404(res, 'Catalog Not Found | PageToScreen');

  const query = (req.query.q || '').trim();
  let items = [];
  try {
    items = await mediaService.getCatalogByCategory(category, query);
  } catch (_) {}

  res.render('catalog', {
    title: `${meta.title} | PageToScreen`,
    description: meta.subtitle,
    canonicalPath: `/catalog/${category}`,
    category,
    meta,
    query,
    items
  });
});

// ---------- Detail pages ----------

// Book page: book + movie/TV adaptations + community vote + comments
router.get('/work/:workId', async (req, res) => {
  const workId = sanitizeId(req.params.workId);
  if (!workId) return render404(res, 'Not Found | PageToScreen');

  if (workId.startsWith('movie_') || workId.startsWith('tv_')) {
    return res.redirect(workPath(workId));
  }

  try {
    const { book, adaptations } = await mediaService.getWorkWithAdaptations(workId);
    const userId = req.session.user && req.session.user.id;

    res.render('work', {
      title: `${book.title} by ${book.author} — Book vs Adaptation | PageToScreen`,
      description: `${book.title} (${book.author}): compare the original book with its movie and TV adaptations.`,
      canonicalPath: `/work/${workId}`,
      ogImage: book.cover,
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'Book',
        name: book.title,
        author: { '@type': 'Person', name: book.author },
        description: book.description,
        image: book.cover || undefined,
        datePublished: book.year || undefined
      },
      book,
      adaptations,
      voteSummary: getVoteSummary(workId),
      userVote: userId ? getUserVote(userId, workId) : null,
      shelfItem: userId ? getShelfItem(userId, workId) : null,
      comments: getComments(workId)
    });
  } catch (err) {
    render404(
      res,
      'Work Not Found | PageToScreen',
      'Requested book or adaptation could not be found.',
      `/work/${workId}`
    );
  }
});

// Movie / TV series page
router.get('/adaptation/:type/:id', async (req, res) => {
  const type = ['tv', 'movie'].includes(req.params.type) ? req.params.type : null;
  const id = sanitizeId(req.params.id);

  if (!type || !id) return render404(res, 'Not Found | PageToScreen');

  try {
    const { media, relatedBooks } = await mediaService.getAdaptationDetails(type, id);
    const userId = req.session.user && req.session.user.id;

    res.render('adaptation', {
      title: `${media.title} (${type === 'tv' ? 'TV Series' : 'Movie'}) — Book vs Screen | PageToScreen`,
      description: media.summary.slice(0, 150),
      canonicalPath: `/adaptation/${type}/${id}`,
      ogImage: media.poster,
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': type === 'tv' ? 'TVSeries' : 'Movie',
        name: media.title,
        description: media.summary,
        image: media.poster || undefined,
        datePublished: media.year || undefined
      },
      media,
      relatedBooks,
      voteSummary: getVoteSummary(media.workId),
      userVote: userId ? getUserVote(userId, media.workId) : null,
      comments: getComments(media.workId)
    });
  } catch (err) {
    render404(
      res,
      'Adaptation Not Found | PageToScreen',
      'Requested movie or TV series could not be found.',
      `/adaptation/${type}/${id}`
    );
  }
});

// ---------- Votes & comments ----------

// Cast, change, or remove (click the same option again) a vote
router.post('/work/:workId/vote', requireAuth, (req, res) => {
  const workId = sanitizeId(req.params.workId);
  const { choice, bookTitle, redirectUrl } = req.body;
  const targetUrl = safeRedirectUrl(redirectUrl, `/work/${workId}`);
  const userId = req.session.user.id;

  if (!VOTE_CHOICES.includes(choice)) {
    return res.status(400).redirect(targetUrl);
  }

  if (getUserVote(userId, workId) === choice) {
    db.prepare('DELETE FROM votes WHERE user_id = ? AND work_id = ?').run(userId, workId);
  } else {
    db.prepare(`
      INSERT INTO votes (user_id, work_id, book_title, choice)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(user_id, work_id) DO UPDATE SET
        choice = excluded.choice,
        book_title = excluded.book_title,
        created_at = CURRENT_TIMESTAMP
    `).run(userId, workId, (bookTitle || 'Untitled').slice(0, 200), choice);
  }

  res.redirect(targetUrl);
});

router.post('/work/:workId/comments', requireAuth, (req, res) => {
  const workId = sanitizeId(req.params.workId);
  const content = (req.body.content || '').trim();
  const redirectUrl = safeRedirectUrl(req.body.redirectUrl, `/work/${workId}`);

  if (workId && content.length > 0 && content.length <= 1000) {
    db.prepare('INSERT INTO comments (work_id, user_id, content) VALUES (?, ?, ?)')
      .run(workId, req.session.user.id, content);
  }

  res.redirect(`${redirectUrl.split('#')[0]}#comments`);
});

router.post('/comments/:id/delete', requireAuth, (req, res) => {
  const commentId = parseInt(req.params.id, 10);
  if (commentId) {
    db.prepare('DELETE FROM comments WHERE id = ? AND user_id = ?')
      .run(commentId, req.session.user.id);
  }
  res.redirect(`${backTo(req).split('#')[0]}#comments`);
});

// ---------- Shelf ----------

const parseRating = (val) => {
  const n = parseInt(val, 10);
  return n >= 1 && n <= 5 ? n : null;
};

router.post('/shelf/save', requireAuth, (req, res) => {
  const {
    workId, bookTitle, bookAuthor, bookCover, bookStatus, bookRating,
    selectedAdaptation, screenId, screenTitle, screenType, screenPoster,
    screenStatus, screenRating, notes
  } = req.body;

  const safeWorkId = sanitizeId(workId);
  if (!safeWorkId || !bookTitle) return res.status(400).redirect('/');

  let finalScreenId = (screenId || '').slice(0, 100);
  let finalScreenTitle = (screenTitle || '').slice(0, 200);
  let finalScreenType = (screenType || '').slice(0, 20);
  let finalScreenPoster = (screenPoster || '').slice(0, 300);

  // Pairing dropdown value: "type|||id|||title|||poster"
  if (selectedAdaptation) {
    const parts = selectedAdaptation.split('|||');
    if (parts.length >= 3) {
      finalScreenType = parts[0].slice(0, 20);
      finalScreenId = parts[1].slice(0, 100);
      finalScreenTitle = parts[2].slice(0, 200);
      finalScreenPoster = (parts[3] || '').slice(0, 300);
    }
  }

  db.prepare(`
    INSERT INTO shelf_items (
      user_id, work_id, book_title, book_author, book_cover,
      book_status, book_rating,
      screen_id, screen_title, screen_type, screen_poster,
      screen_status, screen_rating, notes
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, work_id) DO UPDATE SET
      book_status = excluded.book_status,
      book_rating = excluded.book_rating,
      screen_id = COALESCE(NULLIF(excluded.screen_id, ''), shelf_items.screen_id),
      screen_title = COALESCE(NULLIF(excluded.screen_title, ''), shelf_items.screen_title),
      screen_type = COALESCE(NULLIF(excluded.screen_type, ''), shelf_items.screen_type),
      screen_poster = COALESCE(NULLIF(excluded.screen_poster, ''), shelf_items.screen_poster),
      screen_status = excluded.screen_status,
      screen_rating = excluded.screen_rating,
      notes = excluded.notes,
      updated_at = CURRENT_TIMESTAMP
  `).run(
    req.session.user.id,
    safeWorkId,
    bookTitle.slice(0, 200),
    (bookAuthor || '').slice(0, 150),
    (bookCover || '').slice(0, 300),
    BOOK_STATUSES.includes(bookStatus) ? bookStatus : 'planned',
    parseRating(bookRating),
    finalScreenId,
    finalScreenTitle,
    finalScreenType,
    finalScreenPoster,
    SCREEN_STATUSES.includes(screenStatus) ? screenStatus : 'planned',
    parseRating(screenRating),
    (notes || '').slice(0, 1000)
  );

  res.redirect('/my-shelf');
});

router.post('/shelf/delete/:id', requireAuth, (req, res) => {
  const itemId = parseInt(req.params.id, 10);
  if (itemId) {
    db.prepare('DELETE FROM shelf_items WHERE id = ? AND user_id = ?')
      .run(itemId, req.session.user.id);
  }
  res.redirect('/my-shelf');
});

// A pair is "completed" when both parts are completed, "planned" when both are planned
function pairState(item) {
  if (item.book_status === 'completed' && item.screen_status === 'completed') return 'completed';
  if (item.book_status === 'planned' && item.screen_status === 'planned') return 'planned';
  return 'in_progress';
}

router.get('/my-shelf', requireAuth, (req, res) => {
  const filterStatus = req.query.status || 'all';

  const allItems = db
    .prepare('SELECT * FROM shelf_items WHERE user_id = ? ORDER BY updated_at DESC')
    .all(req.session.user.id);

  const stats = { total: allItems.length, planned: 0, in_progress: 0, completed: 0 };
  for (const item of allItems) stats[pairState(item)]++;

  const items = ['completed', 'planned', 'in_progress'].includes(filterStatus)
    ? allItems.filter((item) => pairState(item) === filterStatus)
    : allItems;

  res.render('shelf', {
    title: 'My Shelf | PageToScreen',
    description: 'Manage your personal reading and watching progress on PageToScreen.',
    canonicalPath: '/my-shelf',
    items,
    stats,
    filterStatus
  });
});

// ---------- SEO & public API ----------

router.get('/sitemap.xml', (req, res) => {
  const works = db
    .prepare('SELECT DISTINCT work_id FROM shelf_items UNION SELECT DISTINCT work_id FROM votes')
    .all();
  const today = new Date().toISOString().slice(0, 10);

  const urls = [
    `  <url><loc>${BASE_URL}/</loc><lastmod>${today}</lastmod><priority>1.0</priority></url>`,
    `  <url><loc>${BASE_URL}/login</loc><priority>0.5</priority></url>`,
    `  <url><loc>${BASE_URL}/register</loc><priority>0.5</priority></url>`,
    ...works.map(
      (w) => `  <url><loc>${BASE_URL}${workPath(w.work_id)}</loc><lastmod>${today}</lastmod><priority>0.8</priority></url>`
    )
  ];

  res.type('application/xml').send(
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>`
  );
});

router.get('/robots.txt', (req, res) => {
  res.type('text/plain').send(
    `User-agent: *\nAllow: /\nAllow: /work/\nAllow: /adaptation/\nDisallow: /my-shelf\nDisallow: /login\nDisallow: /register\nSitemap: ${BASE_URL}/sitemap.xml\n`
  );
});

router.get('/api/public/stats', (req, res) => {
  const communityVerdicts = db
    .prepare('SELECT choice, COUNT(*) as votes FROM votes GROUP BY choice')
    .all();

  const mostComparedWorks = db.prepare(`
    SELECT work_id, book_title, COUNT(*) as total_votes
    FROM votes
    GROUP BY work_id, book_title
    ORDER BY total_votes DESC
    LIMIT 10
  `).all();

  res.json({
    portal: 'PageToScreen',
    generatedAt: new Date().toISOString(),
    communityVerdicts,
    mostComparedWorks
  });
});

// ---------- Account ----------

router.post('/account/avatar', requireAuth, uploadAvatar.single('avatar'), (req, res) => {
  const backUrl = backTo(req, '/my-shelf');
  if (!req.file) return res.redirect(backUrl);

  const userId = req.session.user.id;
  const old = db.prepare('SELECT avatar_url FROM users WHERE id = ?').get(userId);
  if (old) removeAvatarFile(old.avatar_url);

  db.prepare('UPDATE users SET avatar_url = ? WHERE id = ?')
    .run(`/uploads/avatars/${req.file.filename}`, userId);
  res.redirect(backUrl);
});

router.post('/account/avatar/delete', requireAuth, (req, res) => {
  const userId = req.session.user.id;
  const current = db.prepare('SELECT avatar_url FROM users WHERE id = ?').get(userId);
  if (current) removeAvatarFile(current.avatar_url);

  db.prepare('UPDATE users SET avatar_url = NULL WHERE id = ?').run(userId);
  res.redirect(backTo(req, '/my-shelf'));
});

// Delete the account only after password verification
router.post('/account/delete', requireAuth, async (req, res) => {
  const userId = req.session.user.id;

  try {
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (!user) return res.redirect('/');

    const isMatch = await bcrypt.compare(req.body.password || '', user.password_hash);
    if (!isMatch) {
      req.session.accountError = 'Incorrect password. Account was not deleted.';
      return res.redirect(backTo(req));
    }

    removeAvatarFile(user.avatar_url);
    // Shelf items, votes and comments are removed by ON DELETE CASCADE
    db.prepare('DELETE FROM users WHERE id = ?').run(userId);

    req.session.destroy(() => {
      res.clearCookie('connect.sid');
      res.redirect('/');
    });
  } catch (err) {
    console.error('Failed to delete account:', err);
    req.session.accountError = 'Something went wrong while deleting the account.';
    res.redirect(backTo(req));
  }
});

module.exports = router;
