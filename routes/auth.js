const express = require('express');
const bcrypt = require('bcrypt');
const db = require('../db/database');

const router = express.Router();
const SALT_ROUNDS = 12;

// Render registration page
router.get('/register', (req, res) => {
  if (req.session.user) return res.redirect('/my-shelf');
  res.render('register', {
    title: 'Create Account | PageToScreen',
    description: 'Register on PageToScreen to track books, screen adaptations, and vote on your favorites.',
    canonicalPath: '/register',
    error: null
  });
});

// Handle registration form submission
router.post('/register', async (req, res) => {
  const { username, email, password, confirmPassword } = req.body;

  if (!username || !email || !password || !confirmPassword) {
    return res.status(400).render('register', {
      title: 'Create Account | PageToScreen',
      description: 'Register on PageToScreen.',
      canonicalPath: '/register',
      error: 'All fields are required.'
    });
  }

  const cleanUsername = username.trim();
  const cleanEmail = email.trim().toLowerCase();

  if (cleanUsername.length < 3 || cleanUsername.length > 30) {
    return res.status(400).render('register', {
      title: 'Create Account | PageToScreen',
      description: 'Register on PageToScreen.',
      canonicalPath: '/register',
      error: 'Username must be between 3 and 30 characters.'
    });
  }

  if (password.length < 8) {
    return res.status(400).render('register', {
      title: 'Create Account | PageToScreen',
      description: 'Register on PageToScreen.',
      canonicalPath: '/register',
      error: 'Password must be at least 8 characters long.'
    });
  }

  if (password !== confirmPassword) {
    return res.status(400).render('register', {
      title: 'Create Account | PageToScreen',
      description: 'Register on PageToScreen.',
      canonicalPath: '/register',
      error: 'Passwords do not match.'
    });
  }

  try {
    const existing = db
      .prepare('SELECT id FROM users WHERE email = ? OR username = ?')
      .get(cleanEmail, cleanUsername);

    if (existing) {
      return res.status(409).render('register', {
        title: 'Create Account | PageToScreen',
        description: 'Register on PageToScreen.',
        canonicalPath: '/register',
        error: 'A user with this username or email already exists.'
      });
    }

    const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
    const result = db
      .prepare('INSERT INTO users (username, email, password_hash) VALUES (?, ?, ?)')
      .run(cleanUsername, cleanEmail, passwordHash);

    // Regenerate session ID on login/register to prevent session fixation
    req.session.regenerate((err) => {
      if (err) return res.status(500).send('Session initialization failed.');
      req.session.user = {
        id: result.lastInsertRowid,
        username: cleanUsername,
        email: cleanEmail
      };
      res.redirect('/my-shelf');
    });
  } catch (err) {
    res.status(500).render('register', {
      title: 'Create Account | PageToScreen',
      description: 'Register on PageToScreen.',
      canonicalPath: '/register',
      error: 'An unexpected error occurred during registration.'
    });
  }
});

// Render login page
router.get('/login', (req, res) => {
  if (req.session.user) return res.redirect('/my-shelf');
  res.render('login', {
    title: 'Sign In | PageToScreen',
    description: 'Sign in to your PageToScreen shelf.',
    canonicalPath: '/login',
    error: null
  });
});

// Handle login form submission
router.post('/login', async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).render('login', {
      title: 'Sign In | PageToScreen',
      description: 'Sign in to your PageToScreen shelf.',
      canonicalPath: '/login',
      error: 'Please enter both email and password.'
    });
  }

  try {
    const user = db
      .prepare('SELECT id, username, email, password_hash FROM users WHERE email = ?')
      .get(email.trim().toLowerCase());

    if (!user) {
      return res.status(401).render('login', {
        title: 'Sign In | PageToScreen',
        description: 'Sign in to your PageToScreen shelf.',
        canonicalPath: '/login',
        error: 'Invalid email or password.'
      });
    }

    const isValid = await bcrypt.compare(password, user.password_hash);
    if (!isValid) {
      return res.status(401).render('login', {
        title: 'Sign In | PageToScreen',
        description: 'Sign in to your PageToScreen shelf.',
        canonicalPath: '/login',
        error: 'Invalid email or password.'
      });
    }

    // Regenerate session on login (best practice against session fixation)
    req.session.regenerate((err) => {
      if (err) return res.status(500).send('Session error.');
      req.session.user = {
        id: user.id,
        username: user.username,
        email: user.email
      };
      res.redirect('/my-shelf');
    });
  } catch (err) {
    res.status(500).render('login', {
      title: 'Sign In | PageToScreen',
      description: 'Sign in to your PageToScreen shelf.',
      canonicalPath: '/login',
      error: 'An unexpected error occurred during login.'
    });
  }
});

// Destroy session on logout
router.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('connect.sid');
    res.redirect('/');
  });
});

// Middleware to protect authenticated routes
function requireAuth(req, res, next) {
  if (!req.session.user) {
    return res.redirect('/login');
  }
  next();
}

module.exports = { router, requireAuth };
