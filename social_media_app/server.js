const express = require('express');
const { DatabaseSync } = require('node:sqlite');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const SECRET = process.env.JWT_SECRET || 'change-me-in-production';
const db = new DatabaseSync('social.db');
db.exec(`
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, password TEXT NOT NULL, bio TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS posts(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), content TEXT NOT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS comments(id INTEGER PRIMARY KEY, post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id), content TEXT NOT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS likes(user_id INTEGER NOT NULL, post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE, PRIMARY KEY(user_id, post_id));
CREATE TABLE IF NOT EXISTS follows(follower_id INTEGER NOT NULL, followee_id INTEGER NOT NULL, PRIMARY KEY(follower_id, followee_id));
`);

const app = express();
app.use(express.json());
app.use(express.static('public'));

// --- auth helpers ---
const token = u => jwt.sign({ id: u.id, username: u.username }, SECRET, { expiresIn: '7d' });
function auth(req, res, next) {
  try { req.user = jwt.verify((req.headers.authorization || '').replace('Bearer ', ''), SECRET); next(); }
  catch { res.status(401).json({ error: 'Please log in.' }); }
}
function optAuth(req, _res, next) {
  try { req.user = jwt.verify((req.headers.authorization || '').replace('Bearer ', ''), SECRET); } catch { req.user = { id: 0 }; }
  next();
}

app.post('/api/register', (req, res) => {
  const { username = '', password = '' } = req.body;
  if (!/^\w{3,20}$/.test(username)) return res.status(400).json({ error: 'Username: 3-20 letters, numbers or _.' });
  if (password.length < 6) return res.status(400).json({ error: 'Password needs at least 6 characters.' });
  try {
    const r = db.prepare('INSERT INTO users(username,password) VALUES(?,?)').run(username, bcrypt.hashSync(password, 10));
    res.json({ token: token({ id: r.lastInsertRowid, username }), username });
  } catch { res.status(409).json({ error: 'That username is taken.' }); }
});

app.post('/api/login', (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE username=?').get(req.body.username || '');
  if (!u || !bcrypt.compareSync(req.body.password || '', u.password)) return res.status(401).json({ error: 'Wrong username or password.' });
  res.json({ token: token(u), username: u.username });
});

// --- posts ---
const POST_SQL = `
SELECT p.id, p.content, p.created_at, u.username,
  (SELECT COUNT(*) FROM likes WHERE post_id=p.id) AS likes,
  (SELECT COUNT(*) FROM comments WHERE post_id=p.id) AS comments,
  EXISTS(SELECT 1 FROM likes WHERE post_id=p.id AND user_id=@me) AS liked
FROM posts p JOIN users u ON u.id=p.user_id`;

app.get('/api/posts', optAuth, (req, res) => {
  const me = req.user.id;
  let rows;
  if (req.query.author) rows = db.prepare(POST_SQL + ' WHERE u.username=@a ORDER BY p.id DESC').all({ me, a: req.query.author });
  else if (req.query.feed === 'following') rows = db.prepare(POST_SQL + ' WHERE p.user_id IN (SELECT followee_id FROM follows WHERE follower_id=@me) OR p.user_id=@me ORDER BY p.id DESC').all({ me });
  else rows = db.prepare(POST_SQL + ' ORDER BY p.id DESC LIMIT 100').all({ me });
  res.json(rows);
});

app.post('/api/posts', auth, (req, res) => {
  const content = (req.body.content || '').trim();
  if (!content || content.length > 280) return res.status(400).json({ error: 'Posts must be 1-280 characters.' });
  db.prepare('INSERT INTO posts(user_id,content) VALUES(?,?)').run(req.user.id, content);
  res.json({ ok: true });
});

app.delete('/api/posts/:id', auth, (req, res) => {
  const r = db.prepare('DELETE FROM posts WHERE id=? AND user_id=?').run(req.params.id, req.user.id);
  r.changes ? res.json({ ok: true }) : res.status(403).json({ error: 'You can only delete your own posts.' });
});

// --- likes (toggle) ---
app.post('/api/posts/:id/like', auth, (req, res) => {
  const args = [req.user.id, req.params.id];
  const del = db.prepare('DELETE FROM likes WHERE user_id=? AND post_id=?').run(...args);
  if (!del.changes) {
    try { db.prepare('INSERT INTO likes(user_id,post_id) VALUES(?,?)').run(...args); }
    catch { return res.status(404).json({ error: 'Post not found.' }); }
  }
  res.json({ liked: !del.changes, likes: db.prepare('SELECT COUNT(*) c FROM likes WHERE post_id=?').get(req.params.id).c });
});

// --- comments ---
app.get('/api/posts/:id/comments', (req, res) => {
  res.json(db.prepare('SELECT c.id, c.content, c.created_at, u.username FROM comments c JOIN users u ON u.id=c.user_id WHERE c.post_id=? ORDER BY c.id').all(req.params.id));
});

app.post('/api/posts/:id/comments', auth, (req, res) => {
  const content = (req.body.content || '').trim();
  if (!content || content.length > 280) return res.status(400).json({ error: 'Comments must be 1-280 characters.' });
  try { db.prepare('INSERT INTO comments(post_id,user_id,content) VALUES(?,?,?)').run(req.params.id, req.user.id, content); res.json({ ok: true }); }
  catch { res.status(404).json({ error: 'Post not found.' }); }
});

// --- profiles & follow ---
app.get('/api/users/:username', optAuth, (req, res) => {
  const u = db.prepare('SELECT id, username, bio FROM users WHERE username=?').get(req.params.username);
  if (!u) return res.status(404).json({ error: 'User not found.' });
  const count = (sql) => db.prepare(sql).get(u.id).c;
  res.json({
    username: u.username, bio: u.bio,
    posts: count('SELECT COUNT(*) c FROM posts WHERE user_id=?'),
    followers: count('SELECT COUNT(*) c FROM follows WHERE followee_id=?'),
    following: count('SELECT COUNT(*) c FROM follows WHERE follower_id=?'),
    isFollowing: !!db.prepare('SELECT 1 FROM follows WHERE follower_id=? AND followee_id=?').get(req.user.id, u.id),
  });
});

app.put('/api/me', auth, (req, res) => {
  db.prepare('UPDATE users SET bio=? WHERE id=?').run((req.body.bio || '').slice(0, 160), req.user.id);
  res.json({ ok: true });
});

app.post('/api/users/:username/follow', auth, (req, res) => {
  const t = db.prepare('SELECT id FROM users WHERE username=?').get(req.params.username);
  if (!t) return res.status(404).json({ error: 'User not found.' });
  if (t.id === req.user.id) return res.status(400).json({ error: "You can't follow yourself." });
  const del = db.prepare('DELETE FROM follows WHERE follower_id=? AND followee_id=?').run(req.user.id, t.id);
  if (!del.changes) db.prepare('INSERT INTO follows VALUES(?,?)').run(req.user.id, t.id);
  res.json({ isFollowing: !del.changes });
});

app.listen(3000, () => console.log('Running at http://localhost:3000'));
