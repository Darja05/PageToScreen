const express = require('express');
const bcrypt = require('bcrypt');
const db = require('../db/database');

const router = express.Router();
const SALT_ROUNDS = 12;

function renderRegister(res, error = null, status = 200) {
  res.status(status).render('register', {
    title: 'Create Account | PageToScreen',
    description: 'Register on PageToScreen to track books, screen adaptations, and vote on your favorites.',
    canonicalPath: '/register',
    error
  });
}

function renderLogin(res, error = null, status = 200) {
  res.status(status).render('login', {
    title: 'Sign In | PageToScreen',
    description: 'Sign in to your PageToScreen shelf.',
    canonicalPath: '/login',
    error
  });
}

// Regenerate the session ID on login/register to prevent session fixation
function startSession(req, res, user) {
  req.session.regenerate((err) => {
    if (err) return res.status(500).send('Session initialization failed.');
    req.session.user = { id: user.id, username: user.username, email: user.email };
    res.redirect('/my-shelf');
  });
}

router.get('/register', (req, res) => {
  if (req.session.user) return res.redirect('/my-shelf');
  renderRegister(res);
});

router.post('/register', async (req, res) => {
  const { username, email, password, confirmPassword } = req.body;

  if (!username || !email || !password || !confirmPassword) {
    return renderRegister(res, 'All fields are required.', 400);
  }

  const cleanUsername = username.trim();
  const cleanEmail = email.trim().toLowerCase();

  if (cleanUsername.length < 3 || cleanUsername.length > 30) {
    return renderRegister(res, 'Username must be between 3 and 30 characters.', 400);
  }
  if (password.length < 8) {
    return renderRegister(res, 'Password must be at least 8 characters long.', 400);
  }
  if (password !== confirmPassword) {
    return renderRegister(res, 'Passwords do not match.', 400);
  }

  try {
    const existing = db
      .prepare('SELECT id FROM users WHERE email = ? OR username = ?')
      .get(cleanEmail, cleanUsername);

    if (existing) {
      return renderRegister(res, 'A user with this username or email already exists.', 409);
    }

    const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
    const result = db
      .prepare('INSERT INTO users (username, email, password_hash) VALUES (?, ?, ?)')
      .run(cleanUsername, cleanEmail, passwordHash);

    startSession(req, res, {
      id: result.lastInsertRowid,
      username: cleanUsername,
      email: cleanEmail
    });
  } catch (err) {
    renderRegister(res, 'An unexpected error occurred during registration.', 500);
  }
});

router.get('/login', (req, res) => {
  if (req.session.user) return res.redirect('/my-shelf');
  renderLogin(res);
});

router.post('/login', async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return renderLogin(res, 'Please enter both email and password.', 400);
  }

  try {
    const user = db
      .prepare('SELECT id, username, email, password_hash FROM users WHERE email = ?')
      .get(email.trim().toLowerCase());

    const isValid = user && (await bcrypt.compare(password, user.password_hash));
    if (!isValid) {
      return renderLogin(res, 'Invalid email or password.', 401);
    }

    startSession(req, res, user);
  } catch (err) {
    renderLogin(res, 'An unexpected error occurred during login.', 500);
  }
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('connect.sid');
    res.redirect('/');
  });
});

function requireAuth(req, res, next) {
  if (!req.session.user) return res.redirect('/login');
  next();
}

module.exports = { router, requireAuth };
