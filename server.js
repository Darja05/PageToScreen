const express = require('express');
const path = require('path');
const session = require('express-session');
const db = require('./db/database');

const { router: authRouter } = require('./routes/auth');
const portalRouter = require('./routes/portal');

const app = express();
const PORT = process.env.PORT || 3000;

// Server-side rendering with EJS (SEO)
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Security headers
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

app.use(session({
  secret: process.env.SESSION_SECRET || 'pagetoscreen_super_secret_key_2026',
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,              // protects the cookie from XSS theft
    sameSite: 'lax',             // mitigates CSRF
    maxAge: 1000 * 60 * 60 * 24  // 24 hours
  }
}));

// Expose the current user (fresh from DB) and one-time account error to all templates
app.use((req, res, next) => {
  const sessionUser = req.session.user;
  res.locals.currentUser = sessionUser
    ? db
        .prepare('SELECT id, username, email, created_at, avatar_url FROM users WHERE id = ?')
        .get(sessionUser.id) || null
    : null;
  res.locals.accountError = req.session.accountError || null;
  delete req.session.accountError;
  next();
});

app.use('/', authRouter);
app.use('/', portalRouter);

app.use((req, res) => {
  res.status(404).render('404', {
    title: '404 — Page Not Found | PageToScreen',
    description: 'The page you are looking for does not exist.',
    canonicalPath: req.path
  });
});

app.listen(PORT, () => {
  console.log(`PageToScreen server running at http://localhost:${PORT}`);
});
