const express = require('express');
const db = require('../db/database');
const mediaService = require('../services/mediaService');
const { requireAuth } = require('./auth');

const router = express.Router();

const path = require('path');
const fs = require('fs');
const multer = require('multer');
const bcrypt = require('bcrypt');

const avatarDir = path.join(__dirname, '..', 'public', 'uploads', 'avatars');
fs.mkdirSync(avatarDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, avatarDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || '.jpg';
    cb(null, `user_${req.session.user.id}_${Date.now()}${ext}`);
  }
});

const uploadAvatar = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 }, // max 5 MB
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/')) cb(null, true);
    else cb(new Error('Only image files are allowed'));
  }
});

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

  const pct = (n) => (total > 0 ? Math.round((n / total) * 100) : 0);

  return {
    total,
    counts,
    percentages: {
      book: pct(counts.book),
      screen: pct(counts.screen),
      both_good: pct(counts.both_good),
      both_bad: pct(counts.both_bad)
    }
  };
}

// Home page: separate rows for Books, Movies, and TV Series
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

// Dedicated Category Catalog (/catalog/books, /catalog/movies, /catalog/tv)
router.get('/catalog/:category', async (req, res) => {
  const category = req.params.category;
  const metaMap = {
    books: { title: 'Books Catalog', badge: 'Book', subtitle: 'Original novels and literary works available for adaptation comparison.' },
    movies: { title: 'Movies Catalog', badge: 'Movie', subtitle: 'Feature film adaptations across genres and eras.' },
    tv: { title: 'TV Series Catalog', badge: 'TV Series', subtitle: 'Television series and miniseries adapted from books.' }
  };

  if (!metaMap[category]) {
    return res.status(404).render('404', { title: 'Catalog Not Found | PageToScreen' });
  }

  const query = (req.query.q || '').trim();
  let items = [];
  try {
    items = await mediaService.getCatalogByCategory(category, query);
  } catch (_) {}

  res.render('catalog', {
    title: `${metaMap[category].title} | PageToScreen`,
    description: metaMap[category].subtitle,
    canonicalPath: `/catalog/${category}`,
    category,
    meta: metaMap[category],
    query,
    items
  });
});

// Book detail page: book + clickable movie/TV adaptations + community vote + comments
router.get('/work/:workId', async (req, res) => {
  const workId = req.params.workId.replace(/[^a-zA-Z0-9_]/g, '');
  if (!workId) return res.status(404).render('404', { title: 'Not Found | PageToScreen' });

  if (workId.startsWith('movie_')) {
    return res.redirect(`/adaptation/movie/${workId.replace('movie_', '')}`);
  }
  if (workId.startsWith('tv_')) {
    return res.redirect(`/adaptation/tv/${workId.replace('tv_', '')}`);
  }

  try {
    const { book, adaptations } = await mediaService.getWorkWithAdaptations(workId);
    const voteSummary = getVoteSummary(workId);

    let userVote = null;
    let shelfItem = null;

    if (req.session.user) {
      const uid = req.session.user.id;
      const vRow = db
        .prepare('SELECT choice FROM votes WHERE user_id = ? AND work_id = ?')
        .get(uid, workId);
      if (vRow) userVote = vRow.choice;

      shelfItem = db
        .prepare('SELECT * FROM shelf_items WHERE user_id = ? AND work_id = ?')
        .get(uid, workId);
    }

    const comments = db.prepare(`
      SELECT c.id, c.content, c.created_at, c.user_id, u.username, u.avatar_url
      FROM comments c
      JOIN users u ON c.user_id = u.id
      WHERE c.work_id = ?
      ORDER BY c.created_at DESC
    `).all(workId);

    const jsonLd = {
      '@context': 'https://schema.org',
      '@type': 'Book',
      name: book.title,
      author: { '@type': 'Person', name: book.author },
      description: book.description,
      image: book.cover || undefined,
      datePublished: book.year || undefined
    };

    res.render('work', {
      title: `${book.title} by ${book.author} — Book vs Adaptation | PageToScreen`,
      description: `${book.title} (${book.author}): compare the original book with its movie and TV adaptations.`,
      canonicalPath: `/work/${workId}`,
      ogImage: book.cover,
      jsonLd,
      book,
      adaptations,
      voteSummary,
      userVote,
      shelfItem,
      comments
    });
  } catch (err) {
    res.status(404).render('404', {
      title: 'Work Not Found | PageToScreen',
      description: 'Requested book or adaptation could not be found.',
      canonicalPath: `/work/${workId}`
    });
  }
});

// Movie / TV Series detail page
router.get('/adaptation/:type/:id', async (req, res) => {
  const type = req.params.type === 'tv' ? 'tv' : req.params.type === 'movie' ? 'movie' : null;
  const id = (req.params.id || '').replace(/[^a-zA-Z0-9_]/g, '');

  if (!type || !id) {
    return res.status(404).render('404', { title: 'Not Found | PageToScreen' });
  }

  try {
    const { media, relatedBooks } = await mediaService.getAdaptationDetails(type, id);
    const voteSummary = getVoteSummary(media.workId);

    let userVote = null;
    let shelfItem = null;

    if (req.session.user) {
      const uid = req.session.user.id;
      const vRow = db
        .prepare('SELECT choice FROM votes WHERE user_id = ? AND work_id = ?')
        .get(uid, media.workId);
      if (vRow) userVote = vRow.choice;

      shelfItem = db
        .prepare('SELECT * FROM shelf_items WHERE user_id = ? AND work_id = ?')
        .get(uid, media.workId);
    }

    const comments = db.prepare(`
      SELECT c.id, c.content, c.created_at, c.user_id, u.username, u.avatar_url
      FROM comments c
      JOIN users u ON c.user_id = u.id
      WHERE c.work_id = ?
      ORDER BY c.created_at DESC
    `).all(media.workId);

    const jsonLd = {
      '@context': 'https://schema.org',
      '@type': type === 'tv' ? 'TVSeries' : 'Movie',
      name: media.title,
      description: media.summary,
      image: media.poster || undefined,
      datePublished: media.year || undefined
    };

    res.render('adaptation', {
      title: `${media.title} (${type === 'tv' ? 'TV Series' : 'Movie'}) — Book vs Screen | PageToScreen`,
      description: media.summary.slice(0, 150),
      canonicalPath: `/adaptation/${type}/${id}`,
      ogImage: media.poster,
      jsonLd,
      media,
      relatedBooks,
      voteSummary,
      userVote,
      shelfItem,
      comments
    });
  } catch (err) {
    res.status(404).render('404', {
      title: 'Adaptation Not Found | PageToScreen',
      description: 'Requested movie or TV series could not be found.',
      canonicalPath: `/adaptation/${type}/${id}`
    });
  }
});

// Cast, update, or remove (toggle off) a vote
router.post('/work/:workId/vote', requireAuth, (req, res) => {
  const workId = req.params.workId.replace(/[^a-zA-Z0-9_]/g, '');
  const { choice, bookTitle, redirectUrl } = req.body;
  const allowedChoices = ['book', 'screen', 'both_good', 'both_bad'];
  const targetUrl = redirectUrl && redirectUrl.startsWith('/') ? redirectUrl : `/work/${workId}`;

  if (!allowedChoices.includes(choice)) {
    return res.status(400).redirect(targetUrl);
  }

  const existingVote = db
    .prepare('SELECT choice FROM votes WHERE user_id = ? AND work_id = ?')
    .get(req.session.user.id, workId);

  // If user clicks the already selected option again -> remove their vote
  if (existingVote && existingVote.choice === choice) {
    db.prepare('DELETE FROM votes WHERE user_id = ? AND work_id = ?')
      .run(req.session.user.id, workId);
  } else {
    db.prepare(`
      INSERT INTO votes (user_id, work_id, book_title, choice)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(user_id, work_id) DO UPDATE SET
        choice = excluded.choice,
        book_title = excluded.book_title,
        created_at = CURRENT_TIMESTAMP
    `).run(req.session.user.id, workId, (bookTitle || 'Untitled').slice(0, 200), choice);
  }

  res.redirect(targetUrl);
});

// Add a public comment
router.post('/work/:workId/comments', requireAuth, (req, res) => {
  const workId = req.params.workId.replace(/[^a-zA-Z0-9_]/g, '');
  const content = (req.body.content || '').trim();
  const redirectUrl = req.body.redirectUrl && req.body.redirectUrl.startsWith('/')
    ? req.body.redirectUrl
    : `/work/${workId}`;

  if (workId && content.length > 0 && content.length <= 1000) {
    db.prepare(`
      INSERT INTO comments (work_id, user_id, content)
      VALUES (?, ?, ?)
    `).run(workId, req.session.user.id, content);
  }

  res.redirect(`${redirectUrl.split('#')[0]}#comments`);
});

// Delete own comment
router.post('/comments/:id/delete', requireAuth, (req, res) => {
  const commentId = parseInt(req.params.id, 10);
  if (commentId) {
    db.prepare('DELETE FROM comments WHERE id = ? AND user_id = ?').run(
      commentId,
      req.session.user.id
    );
  }
  const backUrl = req.get('Referer') || '/';
  res.redirect(`${backUrl.split('#')[0]}#comments`);
});

// Add or update paired Book + Screen Adaptation on personal shelf
router.post('/shelf/save', requireAuth, (req, res) => {
  const {
    workId,
    bookTitle,
    bookAuthor,
    bookCover,
    bookStatus,
    bookRating,
    selectedAdaptation,
    screenId,
    screenTitle,
    screenType,
    screenPoster,
    screenStatus,
    screenRating,
    notes
  } = req.body;

  const safeWorkId = (workId || '').replace(/[^a-zA-Z0-9_]/g, '');
  if (!safeWorkId || !bookTitle) return res.status(400).redirect('/');

  const allowedBookStatuses = ['planned', 'reading', 'completed'];
  const allowedScreenStatuses = ['planned', 'watching', 'completed'];
  const cleanBookStatus = allowedBookStatuses.includes(bookStatus) ? bookStatus : 'planned';
  const cleanScreenStatus = allowedScreenStatuses.includes(screenStatus) ? screenStatus : 'planned';

  const parseRating = (val) => {
    const n = parseInt(val, 10);
    return n >= 1 && n <= 5 ? n : null;
  };

  let finalScreenId = (screenId || '').slice(0, 100);
  let finalScreenTitle = (screenTitle || '').slice(0, 200);
  let finalScreenType = (screenType || '').slice(0, 20);
  let finalScreenPoster = (screenPoster || '').slice(0, 300);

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
    cleanBookStatus,
    parseRating(bookRating),
    finalScreenId,
    finalScreenTitle,
    finalScreenType,
    finalScreenPoster,
    cleanScreenStatus,
    parseRating(screenRating),
    (notes || '').slice(0, 1000)
  );

  res.redirect('/my-shelf');
});

// Delete item from personal shelf
router.post('/shelf/delete/:id', requireAuth, (req, res) => {
  const itemId = parseInt(req.params.id, 10);
  if (itemId) {
    db.prepare('DELETE FROM shelf_items WHERE id = ? AND user_id = ?').run(itemId, req.session.user.id);
  }
  res.redirect('/my-shelf');
});

// Personal dashboard (/my-shelf)
router.get('/my-shelf', requireAuth, (req, res) => {
  const filterStatus = req.query.status || 'all';
  const uid = req.session.user.id;

  const allItems = db
    .prepare('SELECT * FROM shelf_items WHERE user_id = ? ORDER BY updated_at DESC')
    .all(uid);

  const isCompletedPair = (i) => i.book_status === 'completed' && i.screen_status === 'completed';
  const isPlannedPair = (i) => i.book_status === 'planned' && i.screen_status === 'planned';
  const isInProgressPair = (i) => !isCompletedPair(i) && !isPlannedPair(i);

  const stats = {
    total: allItems.length,
    planned: allItems.filter(isPlannedPair).length,
    in_progress: allItems.filter(isInProgressPair).length,
    completed: allItems.filter(isCompletedPair).length
  };

  let items = allItems;
  if (filterStatus === 'completed') items = allItems.filter(isCompletedPair);
  else if (filterStatus === 'planned') items = allItems.filter(isPlannedPair);
  else if (filterStatus === 'in_progress') items = allItems.filter(isInProgressPair);

  res.render('shelf', {
    title: 'My Shelf | PageToScreen',
    description: 'Manage your personal reading and watching progress on PageToScreen.',
    canonicalPath: '/my-shelf',
    items,
    stats,
    filterStatus
  });
});

// Dynamic XML Sitemap
router.get('/sitemap.xml', (req, res) => {
  const works = db.prepare('SELECT DISTINCT work_id FROM shelf_items UNION SELECT DISTINCT work_id FROM votes').all();
  const baseUrl = 'http://localhost:3000';
  const today = new Date().toISOString().slice(0, 10);

  let xml = `<?xml version="1.0" encoding="UTF-8"?>\n`;
  xml += `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n`;
  xml += `  <url><loc>${baseUrl}/</loc><lastmod>${today}</lastmod><priority>1.0</priority></url>\n`;
  xml += `  <url><loc>${baseUrl}/login</loc><priority>0.5</priority></url>\n`;
  xml += `  <url><loc>${baseUrl}/register</loc><priority>0.5</priority></url>\n`;

  for (const w of works) {
    const loc = w.work_id.startsWith('movie_')
      ? `${baseUrl}/adaptation/movie/${w.work_id.replace('movie_', '')}`
      : w.work_id.startsWith('tv_')
        ? `${baseUrl}/adaptation/tv/${w.work_id.replace('tv_', '')}`
        : `${baseUrl}/work/${w.work_id}`;
    xml += `  <url><loc>${loc}</loc><lastmod>${today}</lastmod><priority>0.8</priority></url>\n`;
  }
  xml += `</urlset>`;

  res.header('Content-Type', 'application/xml');
  res.send(xml);
});

// Robots.txt
router.get('/robots.txt', (req, res) => {
  res.type('text/plain');
  res.send(
    `User-agent: *\nAllow: /\nAllow: /work/\nAllow: /adaptation/\nDisallow: /my-shelf\nDisallow: /login\nDisallow: /register\nSitemap: http://localhost:3000/sitemap.xml\n`
  );
});

// Read-only Public JSON Endpoint
router.get('/api/public/stats', (req, res) => {
  const summary = db.prepare(`
    SELECT choice, COUNT(*) as votes
    FROM votes
    GROUP BY choice
  `).all();

  const topWorks = db.prepare(`
    SELECT work_id, book_title, COUNT(*) as total_votes
    FROM votes
    GROUP BY work_id, book_title
    ORDER BY total_votes DESC
    LIMIT 10
  `).all();

  res.json({
    portal: 'PageToScreen',
    generatedAt: new Date().toISOString(),
    communityVerdicts: summary,
    mostComparedWorks: topWorks
  });
});

// Upload profile avatar from device
router.post('/account/avatar', uploadAvatar.single('avatar'), (req, res) => {
  if (!req.session || !req.session.user) {
    return res.redirect('/login');
  }
  const backUrl = req.get('Referer') || '/my-shelf';

  if (!req.file) {
    return res.redirect(backUrl);
  }

  const userId = req.session.user.id;
  const newAvatarUrl = `/uploads/avatars/${req.file.filename}`;

  // Remove old avatar file if it exists
  const oldUser = db.prepare('SELECT avatar_url FROM users WHERE id = ?').get(userId);
  if (oldUser && oldUser.avatar_url) {
    const oldFilePath = path.join(__dirname, '..', 'public', oldUser.avatar_url);
    if (fs.existsSync(oldFilePath)) {
      fs.unlinkSync(oldFilePath);
    }
  }

  db.prepare('UPDATE users SET avatar_url = ? WHERE id = ?').run(newAvatarUrl, userId);
  res.redirect(backUrl);
});

// Remove profile avatar and revert to default initial
router.post('/account/avatar/delete', (req, res) => {
  if (!req.session || !req.session.user) {
    return res.redirect('/login');
  }

  const userId = req.session.user.id;
  const backUrl = req.get('Referer') || '/my-shelf';

  const currentUserRecord = db.prepare('SELECT avatar_url FROM users WHERE id = ?').get(userId);
  if (currentUserRecord && currentUserRecord.avatar_url) {
    const filePath = path.join(__dirname, '..', 'public', currentUserRecord.avatar_url);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  }

  db.prepare('UPDATE users SET avatar_url = NULL WHERE id = ?').run(userId);
  if (req.session.user) {
    req.session.user.avatar_url = null;
  }

  res.redirect(backUrl);
});

// Delete user account only after password verification
router.post('/account/delete', async (req, res) => {
  if (!req.session || !req.session.user) {
    return res.redirect('/login');
  }

  const userId = req.session.user.id;
  const password = req.body.password || '';

  try {
    const userRecord = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (!userRecord) {
      return res.redirect('/');
    }

    const isMatch = await bcrypt.compare(password, userRecord.password_hash);
    if (!isMatch) {
      req.session.accountError = 'Incorrect password. Account was not deleted.';
      return res.redirect('back');
    }

    // Delete avatar file if present
    if (userRecord.avatar_url) {
      const avatarPath = path.join(__dirname, '..', 'public', userRecord.avatar_url);
      if (fs.existsSync(avatarPath)) {
        fs.unlinkSync(avatarPath);
      }
    }

    const deleteTransaction = db.transaction((id) => {
      db.prepare('DELETE FROM comments WHERE user_id = ?').run(id);
      db.prepare('DELETE FROM shelf_items WHERE user_id = ?').run(id);
      db.prepare('DELETE FROM votes WHERE user_id = ?').run(id);
      db.prepare('DELETE FROM users WHERE id = ?').run(id);
    });

    deleteTransaction(userId);

    req.session.destroy(() => {
      res.clearCookie('connect.sid');
      res.redirect('/');
    });
  } catch (err) {
    console.error('Failed to delete account:', err);
    req.session.accountError = 'Something went wrong while deleting the account.';
    res.redirect('back');
  }
});

module.exports = router;