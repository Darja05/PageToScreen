const express = require('express');
const path = require('path');
const session = require('express-session');
const db = require('./db/database');

const { router: authRouter } = require('./routes/auth');
const portalRouter = require('./routes/portal');

const app = express();
const PORT = 3000;

// Configure EJS template engine (Server-Side Rendering for SEO)
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Security headers (per Technical SEO & Web Security lectures)
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Parse URL-encoded forms, JSON payloads, and serve static assets
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Configure server-side sessions with secure cookie attributes
app.use(session({
  secret: 'pagetoscreen_super_secret_key_2026',
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,      // Mitigates XSS cookie theft
    sameSite: 'lax',     // Mitigates CSRF attacks
    maxAge: 1000 * 60 * 60 * 24 // 24 hours
  }
}));

// Expose authenticated user object to all EJS templates
app.use((req, res, next) => {
  if (req.session && req.session.user) {
    const freshUser = db
      .prepare('SELECT id, username, email, created_at, avatar_url FROM users WHERE id = ?')
      .get(req.session.user.id);
    res.locals.currentUser = freshUser || null;
  } else {
    res.locals.currentUser = null;
  }
  res.locals.accountError = req.session ? req.session.accountError : null;
  if (req.session) delete req.session.accountError;
  next();
});

// Mount application routes
app.use('/', authRouter);
app.use('/', portalRouter);

// Custom 404 Not Found handler (not blocked by robots.txt per SEO lecture)
app.use((req, res) => {
  res.status(404).render('404', {
    title: '404 — Page Not Found | PageToScreen',
    description: 'The page you are looking for does not exist.',
    canonicalPath: req.path
  });
});

// Добавить публичный комментарий
app.post('/works/:workId/comments', (req, res) => {
  if (!req.session || !req.session.userId) {
    return res.redirect('/login');
  }

  const workId = req.params.workId;
  const content = (req.body.content || '').trim();

  if (content.length > 0 && content.length <= 1000) {
    db.prepare(`
      INSERT INTO comments (work_id, user_id, content)
      VALUES (?, ?, ?)
    `).run(workId, req.session.userId, content);
  }

  // Возвращаем пользователя обратно на страницу произведения к блоку комментариев
  const backUrl = req.get('Referer') || '/';
  res.redirect(backUrl.split('#')[0] + '#comments');
});

// Удалить свой комментарий
app.post('/comments/:id/delete', (req, res) => {
  if (!req.session || !req.session.userId) {
    return res.redirect('/login');
  }

  db.prepare(`
    DELETE FROM comments
    WHERE id = ? AND user_id = ?
  `).run(req.params.id, req.session.userId);

  const backUrl = req.get('Referer') || '/';
  res.redirect(backUrl.split('#')[0] + '#comments');
});

app.listen(PORT, () => {
  console.log(`PageToScreen server running at http://localhost:${PORT}`);
});