const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let me = localStorage.getItem('username');
let feedMode = 'all';

async function api(path, method = 'GET', body) {
  const headers = { 'Content-Type': 'application/json' };
  const t = localStorage.getItem('token');
  if (t) headers.Authorization = 'Bearer ' + t;
  const res = await fetch('/api' + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}
const ago = d => new Date(d.replace(' ', 'T') + 'Z').toLocaleString();

function renderNav() {
  $('#nav').innerHTML = me
    ? `<a href="#/u/${esc(me)}">@${esc(me)}</a><button class="ghost" style="color:#fff;border-color:#fff" id="out">Log out</button>`
    : `<a href="#/login">Log in</a>`;
  if (me) $('#out').onclick = () => { localStorage.clear(); me = null; location.hash = '#/login'; route(); };
}

// ---------- Login / register ----------
function loginView() {
  $('#app').innerHTML = `<div class="card"><h2>Join or log in</h2>
    <input id="u" placeholder="Username" autocomplete="username">
    <input id="p" type="password" placeholder="Password (6+ characters)" autocomplete="current-password">
    <div class="error" id="err"></div>
    <button id="login">Log in</button> <button class="ghost" id="reg">Create account</button></div>`;
  const go = kind => async () => {
    try {
      const d = await api('/' + kind, 'POST', { username: $('#u').value, password: $('#p').value });
      localStorage.setItem('token', d.token); localStorage.setItem('username', d.username);
      me = d.username; location.hash = '#/'; route();
    } catch (e) { $('#err').textContent = e.message; }
  };
  $('#login').onclick = go('login'); $('#reg').onclick = go('register');
}

// ---------- Posts ----------
function postHTML(p) {
  return `<article class="card" data-id="${p.id}">
    <div class="post-head"><a href="#/u/${esc(p.username)}"><b>@${esc(p.username)}</b></a><span class="meta">${ago(p.created_at)}</span></div>
    <p>${esc(p.content)}</p>
    <div class="actions">
      <button class="like ${p.liked ? 'on' : ''}">${p.liked ? '♥' : '♡'} ${p.likes}</button>
      <button class="cmt">💬 ${p.comments}</button>
      ${p.username === me ? '<button class="del">Delete</button>' : ''}
    </div>
    <div class="comments"></div></article>`;
}

function wirePosts(reload) {
  document.querySelectorAll('article').forEach(el => {
    const id = el.dataset.id;
    el.querySelector('.like').onclick = async () => { try { await api(`/posts/${id}/like`, 'POST'); reload(); } catch { location.hash = '#/login'; } };
    const del = el.querySelector('.del');
    if (del) del.onclick = async () => { if (confirm('Delete this post?')) { await api('/posts/' + id, 'DELETE'); reload(); } };
    el.querySelector('.cmt').onclick = () => toggleComments(el, id, reload);
  });
}

async function toggleComments(el, id, reload) {
  const box = el.querySelector('.comments');
  if (box.innerHTML) return (box.innerHTML = '');
  const list = await api(`/posts/${id}/comments`);
  box.innerHTML = list.map(c => `<div class="comment"><b>@${esc(c.username)}</b> ${esc(c.content)}</div>`).join('') +
    (me ? `<input placeholder="Write a comment" maxlength="280"><button>Reply</button>` : `<p class="meta"><a href="#/login">Log in</a> to comment.</p>`);
  const btn = box.querySelector('button');
  if (btn) btn.onclick = async () => {
    const v = box.querySelector('input').value;
    try { await api(`/posts/${id}/comments`, 'POST', { content: v }); await reload(); } catch (e) { alert(e.message); }
  };
}

// ---------- Home ----------
async function homeView() {
  $('#app').innerHTML = `${me ? `<div class="card"><textarea id="txt" maxlength="280" placeholder="What's happening?"></textarea><button id="post">Post</button> <span class="error" id="err"></span></div>
    <div class="tabs"><button data-m="all">Everyone</button><button data-m="following">Following</button></div>` : ''}<div id="list"></div>`;
  const load = async () => {
    document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.m === feedMode));
    const posts = await api('/posts' + (feedMode === 'following' ? '?feed=following' : ''));
    $('#list').innerHTML = posts.map(postHTML).join('') ||
      `<div class="empty">${feedMode === 'following' ? 'Follow someone to fill this feed.' : 'No posts yet. Write the first one.'}</div>`;
    wirePosts(load);
  };
  if (me) {
    $('#post').onclick = async () => {
      try { await api('/posts', 'POST', { content: $('#txt').value }); $('#txt').value = ''; load(); } catch (e) { $('#err').textContent = e.message; }
    };
    document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => { feedMode = b.dataset.m; load(); });
  } else feedMode = 'all';
  load();
}

// ---------- Profile ----------
async function profileView(name) {
  let u;
  try { u = await api('/users/' + encodeURIComponent(name)); }
  catch (e) { return ($('#app').innerHTML = `<div class="empty">${esc(e.message)}</div>`); }
  const mine = u.username === me;
  $('#app').innerHTML = `<div class="card"><h2>@${esc(u.username)}</h2>
    <p id="bio">${esc(u.bio) || '<span class="meta">No bio yet.</span>'}</p>
    <div class="stats"><span><b>${u.posts}</b> posts</span><span><b>${u.followers}</b> followers</span><span><b>${u.following}</b> following</span></div>
    ${mine ? '<button class="ghost" id="edit">Edit bio</button>' : me ? `<button id="follow" class="${u.isFollowing ? 'ghost' : ''}">${u.isFollowing ? 'Unfollow' : 'Follow'}</button>` : ''}
    </div><div id="list"></div>`;
  if (mine) $('#edit').onclick = async () => {
    const bio = prompt('Your bio (160 characters max)', u.bio);
    if (bio !== null) { await api('/me', 'PUT', { bio }); profileView(name); }
  };
  else if (me) $('#follow').onclick = async () => { await api(`/users/${u.username}/follow`, 'POST'); profileView(name); };
  const load = async () => {
    const posts = await api('/posts?author=' + encodeURIComponent(u.username));
    $('#list').innerHTML = posts.map(postHTML).join('') || '<div class="empty">No posts yet.</div>';
    wirePosts(load);
  };
  load();
}

function route() {
  renderNav();
  const h = location.hash || '#/';
  if (h === '#/login') loginView();
  else if (h.startsWith('#/u/')) profileView(decodeURIComponent(h.slice(4)));
  else homeView();
}
window.addEventListener('hashchange', route);
route();
