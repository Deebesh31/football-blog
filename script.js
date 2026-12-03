'use strict';

(() => {
  const grid = document.getElementById('story-grid');
  const transferGrid = document.getElementById('transfer-wire-grid');
  const transferStatus = document.getElementById('transfer-wire-status');
  const state = { page: 1, hasMore: false, loading: false, requestVersion: 0, query: '', category: '', user: null, myArticles: [], articleId: window.location.pathname.startsWith('/article/') ? window.location.pathname.split('/').pop() : null };
  const overlayRoot = document.getElementById('overlay-root');
  const heroCopy = document.querySelector('.hero-copy');
  const heroArt = document.querySelector('.hero-art');
  const defaultHeroCopy = heroCopy?.innerHTML;
  const defaultHeroArt = heroArt?.innerHTML;
  let searchTimer;
  let modalReturnFocus = null;
  let adminEmailLink;
  let registrationToken;

  const escape = (value = '') => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  function articleContentHtml(content = '') {
    const text = String(content);
    const sourceSection = text.match(/\n\nSources for review:\n([\s\S]*)$/);
    const story = sourceSection ? text.slice(0, sourceSection.index) : text;
    const sources = new Map();
    for (const line of sourceSection?.[1].split('\n') || []) {
      const match = line.match(/^\[(\d+)\]\s*(.*?)\s+—\s+(https:\/\/\S+)$/);
      if (match) sources.set(match[1], { title: match[2], url: match[3] });
    }
    const paragraphs = escape(story).split(/\n\s*\n/).map((paragraph) => paragraph
      .replace(/\[(\d+)\]/g, (marker, number) => sources.has(number) ? `<a href="#source-${number}" aria-label="Source ${number}">${marker}</a>` : marker)
      .replace(/\n/g, '<br>')).map((paragraph) => `<p>${paragraph}</p>`).join('');
    const sourceList = [...sources.entries()].map(([number, source]) => `<li id="source-${number}"><a href="${escape(source.url)}" target="_blank" rel="noopener noreferrer">[${number}] ${escape(source.title)}</a></li>`).join('');
    return paragraphs + (sourceList ? `<aside class="article-sources"><strong>Sources</strong><ol>${sourceList}</ol></aside>` : '');
  }
  const dateLabel = (value) => { const date = value ? new Date(value) : null; return date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : ''; };
  const toast = (message) => {
    let region = document.querySelector('.toast-region');
    if (!region) { region = document.createElement('div'); region.className = 'toast-region'; region.setAttribute('role', 'status'); region.setAttribute('aria-live', 'polite'); document.body.append(region); }
    const item = document.createElement('div'); item.className = 'toast'; item.textContent = message; region.append(item); setTimeout(() => item.remove(), 3200);
  };
  async function api(url, options = {}) {
    const response = await fetch(url, { credentials: 'same-origin', ...options, headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) } });
    if (response.status === 204) return null;
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
    return data;
  }
  function updateAccountButton() {
    const button = document.getElementById('account-button');
    if (!button) return;
    const name = state.user?.displayName?.trim() || state.user?.username || '';
    const signedIn = Boolean(state.user);
    button.classList.toggle('account-identity', signedIn);
    button.setAttribute('aria-haspopup', 'dialog');
    button.setAttribute('aria-label', signedIn ? `Open profile for ${name}` : 'Sign in');
    if (signedIn) {
      const initials = name.split(/\s+/).slice(0, 2).map(part => Array.from(part)[0]).join('').toUpperCase();
      const role = state.user.role === 'admin' ? 'Editor' : 'Reader';
      const avatarUrl = /^https:\/\//i.test(state.user.avatarUrl || '') ? state.user.avatarUrl : '';
      button.title = name;
      button.innerHTML = `<span class="account-avatar" aria-hidden="true"><span>${escape(initials)}</span>${avatarUrl ? `<img src="${escape(avatarUrl)}" alt="" referrerpolicy="no-referrer">` : ''}</span><span class="account-details"><span class="account-name">${escape(name)}</span><span class="account-role">${role}</span></span><span class="account-chevron" aria-hidden="true"></span>`;
      const avatar = button.querySelector('img');
      avatar?.addEventListener('error', () => avatar.remove(), { once: true });
    } else {
      button.removeAttribute('title');
      button.textContent = 'Sign in';
    }
    const mobileAccount = document.querySelector('.mobile-nav [data-action="account"]');
    if (mobileAccount) mobileAccount.textContent = signedIn ? name : 'Sign in';
    document.querySelectorAll('[data-action="write"]').forEach((element) => { element.hidden = !state.user; });
    document.querySelectorAll('[data-action="register"], [data-comment-sign-in]').forEach((element) => { element.hidden = Boolean(state.user); });
    const commentForm = document.getElementById('comment-form');
    if (commentForm) commentForm.hidden = !state.user;
    const role = state.user?.role || '';
    if ((document.documentElement.dataset.gazetteAccount || '') !== role) {
      document.documentElement.dataset.gazetteAccount = role;
      document.dispatchEvent(new Event('gazette:session'));
    }
  }
  async function loadSession() {
    try { const data = await api('/api/me'); state.user = data.user; }
    catch { state.user = null; }
    updateAccountButton();
  }
  function storyCard(article, index) {
    const title = escape(article.title || 'Untitled story');
    const slug = encodeURIComponent(article.slug || article._id);
    const cover = article.imageUrl ? `<img src="${escape(article.imageUrl)}" alt="${escape(article.imageAlt || article.title)}" loading="${index < 2 ? 'eager' : 'lazy'}" decoding="async">` : '<span class="story-placeholder" aria-hidden="true"></span>';
    return `<article class="story-card" style="--i:${index % 8}"><a class="story-cover" href="/article/${slug}" aria-label="Read: ${title}">${cover}<span class="story-label">${escape(article.category || 'Football')}</span></a><p class="story-meta">${escape(article.category || 'Football')} <b></b> ${escape(dateLabel(article.publishedAt || article.createdAt || article.timestamp))}</p><h3 class="story-title"><a href="/article/${slug}">${title}</a></h3>${article.excerpt ? `<p class="story-excerpt">${escape(article.excerpt)}</p>` : ''}<div class="story-byline"><span>By <span>${escape(article.author || 'Gazette contributor')}</span></span><div class="story-card-actions"><button class="mini-action" data-save="${escape(article.id || article._id)}" aria-label="Save ${title}"><span class="ui-icon ui-plus" aria-hidden="true"></span> Save</button><span>${article.likeCount || 0} likes</span></div></div></article>`;
  }
  function showEmpty(message, description = 'There are no published stories matching this view yet.', actionText = 'Write a story', action = 'write') {
    const actionIcon = action === 'retry' ? 'ui-reload' : 'ui-arrow ui-arrow-ne';
    const button = action !== 'write' || state.user
      ? `<button class="button button-lime" data-action="${escape(action)}">${escape(actionText)} <span class="ui-icon ${actionIcon}" aria-hidden="true"></span></button>` : '';
    grid.innerHTML = `<div class="story-empty"><div><h3>${escape(message)}</h3><p>${escape(description)}</p></div>${button}</div>`;
  }
  function transferCard(transfer, index) {
    const player = escape(transfer.playerName || 'Player not listed');
    const from = escape(transfer.fromTeamName || 'Club not listed');
    const to = escape(transfer.toTeamName || 'Club not listed');
    const date = dateLabel(transfer.transferDate);
    const details = [transfer.transferType, transfer.transferFee]
      .map((value) => String(value || '').trim())
      .filter((value) => value && !/^n\/?a$/i.test(value))
      .map(escape);
    return `<article class="transfer-card"><div class="transfer-card-top"><span class="transfer-index">${String(index + 1).padStart(2, '0')}</span><time datetime="${escape(transfer.transferDate)}">${escape(date)}</time></div><h3>${player}</h3><p class="transfer-route"><span>${from}</span><span class="ui-icon ui-arrow" aria-hidden="true"></span><span>${to}</span></p>${details.length ? `<p class="transfer-detail">${details.join(' <span aria-hidden="true">·</span> ')}</p>` : '<p class="transfer-detail">Transfer details not listed</p>'}</article>`;
  }
  async function loadTransfers() {
    if (!transferGrid || !transferStatus) return;
    try {
      const data = await api('/api/transfers');
      if (data.items?.length) {
        transferGrid.innerHTML = data.items.map(transferCard).join('');
        transferStatus.textContent = data.lastUpdated ? `Last data sync · ${dateLabel(data.lastUpdated)}` : 'Transfer data available';
      } else {
        transferGrid.innerHTML = '<p class="transfer-wire-empty">No recent player moves are listed yet. Check back after the next data sync.</p>';
        transferStatus.textContent = data.lastUpdated ? `Last data sync · ${dateLabel(data.lastUpdated)}` : 'Waiting for the first scheduled data sync';
      }
    } catch {
      transferGrid.innerHTML = '<p class="transfer-wire-empty">Transfer data is temporarily unavailable.</p>';
      transferStatus.textContent = 'Transfer data is temporarily unavailable';
      transferStatus.classList.add('transfer-wire-error');
    }
  }
  function featureStory(article) {
    const copy = document.querySelector('.hero-copy'); const art = document.querySelector('.hero-art');
    if (!copy || !art) return;
    copy.classList.add('hero-copy-featured');
    const title = escape(article.title); const link = `/article/${encodeURIComponent(article.slug || article._id)}`;
    copy.innerHTML = `<p class="hero-kicker"><span class="lime-rule"></span> THIS WEEK’S LEAD STORY</p><p class="eyebrow hero-feature-category">${escape(article.category || 'Football')}</p><h1 class="featured-title"><a href="${link}">${title}</a></h1><p class="hero-deck">${escape(article.excerpt || article.subtitle || '')}</p><a class="text-link" href="${link}">Read the story <span class="ui-icon ui-arrow ui-arrow-ne" aria-hidden="true"></span></a><div class="hero-foot"><span class="issue-mark">BY ${escape(article.author || 'GAZETTE CONTRIBUTOR')}</span><span class="issue-line"></span><span class="issue-mark">${escape(dateLabel(article.publishedAt || article.createdAt))}</span></div>`;
    if (article.imageUrl) {
      art.classList.add('hero-art-featured');
      art.innerHTML = `<img class="hero-feature-image" src="${escape(article.imageUrl)}" alt="${escape(article.imageAlt || article.title)}" fetchpriority="high" decoding="async"><div class="hero-feature-overlay"></div><div class="hero-art-caption"><span>${escape(article.category || 'FOOTBALL').toUpperCase()}</span><span>THE GAZETTE FRONT PAGE</span></div>`;
    }
  }
  function resetFeature() {
    if (!heroCopy || !heroArt || !defaultHeroCopy) return;
    heroCopy.classList.remove('hero-copy-featured');
    heroCopy.innerHTML = defaultHeroCopy;
    heroArt.classList.remove('hero-art-featured');
    heroArt.innerHTML = defaultHeroArt;
  }
  async function loadArticles(append = false) {
    if (!grid) return;
    if (state.loading && append) return;
    const requestVersion = ++state.requestVersion;
    const requestedPage = append ? state.page : 1;
    const requestedQuery = state.query;
    const requestedCategory = state.category;
    const requestedSort = new URLSearchParams(location.search).get('sort') || 'latest';
    state.loading = true;
    const status = document.getElementById('story-status');
    const more = document.getElementById('load-more');
    if (!append) {
      state.page = 1;
      status.classList.remove('error-text');
      status.textContent = 'Finding the latest stories…';
      grid.innerHTML = '';
      grid.classList.remove('single-story');
      more.hidden = true;
      more.disabled = false;
      more.innerHTML = 'Load more stories <span class="ui-icon ui-arrow ui-arrow-down" aria-hidden="true"></span>';
    }
    else { more.disabled = true; more.textContent = 'Loading…'; }
    const params = new URLSearchParams({ page: String(requestedPage), limit: '9', sort: requestedSort });
    if (requestedQuery) params.set('q', requestedQuery);
    if (requestedCategory) params.set('category', requestedCategory);
    try {
      const data = await api(`/api/articles?${params}`);
      if (requestVersion !== state.requestVersion) return;
      status.textContent = '';
      let visibleItems = data.items;
      if (!append && requestedPage === 1 && !requestedQuery && !requestedCategory && data.items[0]) {
        featureStory(data.items[0]);
        visibleItems = data.items.slice(1);
      } else if (!append && (requestedQuery || requestedCategory)) resetFeature();
      if (!visibleItems.length && !append) {
        if (data.total && !requestedQuery && !requestedCategory) showEmpty('You’re all caught up.', 'The lead story is up top. There are no other stories in this feed yet.', 'Write another story');
        else if (requestedQuery || requestedCategory) showEmpty('No stories found.', 'No published stories match this search or category. Try a different view.', 'Write a story');
        else showEmpty('The first story is waiting.', 'There are no published stories yet. Be the first to share your angle.', 'Be the first to write');
      } else if (visibleItems.length) grid.insertAdjacentHTML('beforeend', visibleItems.map(storyCard).join(''));
      grid.classList.toggle('single-story', grid.children.length === 1);
      state.hasMore = data.hasMore;
      more.hidden = !state.hasMore;
      more.disabled = false;
      more.innerHTML = 'Load more stories <span class="ui-icon ui-arrow ui-arrow-down" aria-hidden="true"></span>';
      const count = document.getElementById('feed-count');
      count.textContent = data.total ? `${Math.min(requestedPage * data.limit, data.total)} OF ${data.total} STORIES` : '';
      if (!data.total && !requestedQuery && !requestedCategory) document.getElementById('feed-count').textContent = '';
    } catch (error) {
      if (requestVersion !== state.requestVersion) return;
      status.textContent = error.message;
      status.classList.add('error-text');
      if (!append) showEmpty('Stories are taking a breather.', 'The story desk could not connect. Check the connection and try again.', 'Try again', 'retry');
    } finally {
      if (requestVersion === state.requestVersion) state.loading = false;
    }
  }
  function showModal(content, className = '') {
    if (!overlayRoot.querySelector('[role="dialog"]')) modalReturnFocus = document.activeElement;
    overlayRoot.innerHTML = `<div class="modal-backdrop" data-backdrop><section class="modal ${className}" role="dialog" aria-modal="true" aria-labelledby="modal-heading">${content}<button class="modal-close" data-close aria-label="Close dialog"><span class="ui-icon ui-close" aria-hidden="true"></span></button></section></div>`;
    document.body.classList.add('modal-open');
    overlayRoot.querySelector('input,textarea,button:not([data-close])')?.focus();
  }
  function closeModal() {
    overlayRoot.innerHTML = '';
    document.body.classList.remove('modal-open');
    if (modalReturnFocus instanceof HTMLElement && modalReturnFocus.isConnected) modalReturnFocus.focus();
    modalReturnFocus = null;
  }
  function closeMobileMenu() {
    const button = document.getElementById('menu-toggle');
    const nav = document.getElementById('mobile-nav');
    if (!button || !nav) return;
    button.setAttribute('aria-expanded', 'false');
    button.setAttribute('aria-label', 'Open menu');
    nav.hidden = true;
  }
  const accountModes = {
    login: { title: 'Sign in', submit: 'Sign in' },
    register: { title: 'Create your account', submit: 'Create account' },
    recover: { title: 'Reset your password', submit: 'Send reset link' },
    resend: { title: 'Resend confirmation', submit: 'Send confirmation link' },
  };
  function accountModal(mode = 'login', email = '', notice = '') {
    if (state.user && mode === 'login' && !notice) return showProfileModal();
    const { title, submit } = accountModes[mode];
    const registering = mode === 'register';
    const login = mode === 'login';
    const displayName = registering ? '<label>Display name<input name="displayName" autocomplete="nickname" required minlength="2" maxlength="60"></label>' : '';
    const password = registering || login ? `<label>Password<input name="password" type="password" autocomplete="${registering ? 'new-password' : 'current-password'}" ${registering ? 'minlength="12" aria-describedby="password-hint"' : ''} required maxlength="128"></label>` : '';
    const hint = registering ? '<p class="modal-copy" id="password-hint">Use at least 12 characters. We’ll email you a confirmation link.</p>' : '';
    showModal(`<p class="eyebrow">GOALPOST GAZETTE</p><h2 id="modal-heading">${title}</h2>
      ${notice ? `<p class="modal-copy" role="status">${escape(notice)}</p>` : ''}
      <form class="form-stack" id="auth-form" method="post" data-mode="${mode}">
        ${displayName}<label>Email address<input name="email" type="email" autocomplete="username" value="${escape(email)}" required maxlength="254"></label>
        ${password}${hint}<div class="form-error" id="auth-error" role="alert"></div>
        <button class="button button-lime" type="submit">${submit}</button>
        ${login ? '<button class="button button-outline" type="button" data-auth-mode="register">Create account</button><button type="button" data-auth-mode="recover">Forgot your password?</button><button type="button" data-auth-mode="resend">Resend confirmation email</button>' : '<button class="button button-outline" type="button" data-auth-mode="login">Back to sign in</button>'}
      </form>`, 'auth-modal');
  }
  function openRegistrationFlow(params) {
    const confirmationPage = location.pathname === '/account/confirm';
    if (!confirmationPage && location.pathname !== '/') return false;
    const link = new URLSearchParams(location.hash.slice(1));
    const type = link.get('type');
    if (confirmationPage && link.get('token_hash') && ['signup', 'email'].includes(type)) {
      registrationToken = link.get('token_hash');
      history.replaceState({}, '', '/account/confirm');
      showModal(`<h2 id="modal-heading">Confirm your email</h2>
        <p class="modal-copy">Confirm your email to finish creating your Gazette account.</p>
        <form class="form-stack" id="account-confirm-form" method="post">
          <div class="form-error" id="auth-error" role="alert"></div>
          <button class="button button-lime" type="submit">Confirm email</button>
          <button class="button button-outline" type="button" data-auth-mode="resend">Request a new link</button>
        </form>`, 'auth-modal');
      return true;
    }
    if (['signup', 'email'].includes(type) && link.has('access_token')) {
      history.replaceState({}, '', '/');
      accountModal('login', '', 'Your email is confirmed. Sign in to use your account.');
      return true;
    }
    if (confirmationPage) {
      history.replaceState({}, '', '/');
      accountModal('resend', '', 'Open the link from your confirmation email or request a new one.');
      return true;
    }
    if (params.get('account') === 'register') {
      accountModal('register');
      return true;
    }
    return false;
  }
  function showAdminEmailLink() {
    const invite = adminEmailLink.type === 'invite';
    showModal(`<h2 id="modal-heading">${invite ? 'Confirm your admin email' : 'Reset your password'}</h2>
      <form class="form-stack" id="admin-verify-form" method="post">
        <div class="form-error" id="auth-error" role="alert"></div>
        <button class="button button-lime" type="submit">Continue</button>
        ${invite ? '' : '<button class="button button-outline" type="button" data-auth-mode="recover">Request a new reset link</button>'}
      </form>`, 'auth-modal');
  }
  function showAdminPasswordForm() {
    showModal(`<h2 id="modal-heading">Set your password</h2>
      <form class="form-stack" id="admin-password-form" method="post">
        <label>New password<input name="password" type="password" autocomplete="new-password" minlength="12" maxlength="128" required></label>
        <label>Confirm password<input name="confirmation" type="password" autocomplete="new-password" minlength="12" maxlength="128" required></label>
        <div class="form-error" id="auth-error" role="alert"></div>
        <button class="button button-lime" type="submit">Save password</button>
      </form>`, 'auth-modal');
  }
  function openAdminEmailFlow(params) {
    const isAccessPage = location.pathname === '/admin/access';
    if (!isAccessPage && location.pathname !== '/') return;
    const link = new URLSearchParams(location.hash.slice(1));
    const type = link.get('type');
    const tokenHash = link.get('token_hash');
    const accessToken = link.get('access_token');
    const isEmailLink = (type === 'recovery' && (tokenHash || accessToken))
      || (isAccessPage && type === 'invite' && tokenHash);
    const linkError = link.get('error_code') || params.get('error_code');
    if (isEmailLink) {
      adminEmailLink = tokenHash ? { tokenHash, type } : { accessToken, type };
      history.replaceState({}, '', '/admin/access');
      showAdminEmailLink();
    } else if (linkError === 'otp_expired' || (isAccessPage && linkError)) {
      history.replaceState({}, '', '/admin/access');
      accountModal('recover');
      document.getElementById('auth-error').textContent = 'This email link is invalid or has expired. Request a fresh link.';
    } else if (isAccessPage && params.get('step') === 'password') {
      showAdminPasswordForm();
    } else if (isAccessPage) {
      accountModal();
    }
  }
  function showProfileModal() {
    const queue = state.user.role === 'admin' ? '<button class="button button-outline" data-review-queue>Review submissions</button><a class="button button-outline" href="/newsroom">Editorial Control Centre</a>' : '';
    showModal(`<p class="eyebrow">YOUR ACCOUNT</p><h2 id="modal-heading">${escape(state.user.displayName || state.user.username)}</h2><div class="profile-menu"><button class="button button-outline" data-my-stories>My stories</button>${queue}<button class="button button-outline" data-my-saved>Saved stories</button><button class="button button-outline" data-edit-profile>Edit profile</button><button class="button button-outline" data-logout>Sign out</button></div>`, 'profile-modal');
  }
  function editProfileModal() {
    showModal(`<p class="eyebrow">YOUR ACCOUNT</p><h2 id="modal-heading">Make it yours.</h2><form class="form-stack" id="profile-form"><label>Display name<input name="displayName" maxlength="60" minlength="2" value="${escape(state.user.displayName || state.user.username)}" required /></label><label>Favourite club<input name="favouriteClub" maxlength="60" value="${escape(state.user.favouriteClub || '')}" /></label><label>About you<textarea name="bio" maxlength="500" placeholder="A few words about your football life">${escape(state.user.bio || '')}</textarea></label><label>Avatar image URL<input name="avatarUrl" type="url" placeholder="HTTPS image URL" value="${escape(state.user.avatarUrl || '')}" /></label><div class="form-error" id="form-error" role="alert"></div><button class="button button-lime" type="submit">Save profile <span class="ui-icon ui-arrow ui-arrow-ne" aria-hidden="true"></span></button></form>`, 'auth-modal');
  }
  function editorModal(article = {}) {
    if (!state.user) return accountModal();
    const isEditor = state.user.role === 'admin';
    const requiresReview = !isEditor || article.sourceKind === 'ai' || Boolean(article.matchdayStage);
    const categories = ['Analysis', 'Match review', 'Opinion', 'Transfers', 'Culture', 'Club stories', 'Football'];
    if (article.category && !categories.includes(article.category)) categories.push(article.category);
    const options = categories.map(category => `<option${category === article.category ? ' selected' : ''}>${escape(category)}</option>`).join('');
    const words = article.content?.trim().split(/\s+/).filter(Boolean).length || 0;
    showModal(`<p class="eyebrow">THE WRITING ROOM</p><h2 id="modal-heading">${article.id ? 'Edit your draft' : 'Write a story'}</h2><p class="modal-copy">${requiresReview ? 'Save a private draft and submit it when it’s ready for review.' : 'Save a draft or publish it to the front page.'}</p>
      <form class="form-stack" id="editor-form" data-article-id="${escape(article.id || '')}">
        <label>Headline<input class="editor-title" name="title" maxlength="140" minlength="8" value="${escape(article.title || '')}" required></label>
        <label>Short introduction<input name="subtitle" maxlength="240" value="${escape(article.subtitle || '')}"></label>
        <label>Category<select name="category">${options}</select></label>
        <label>Cover image URL (optional)<input name="imageUrl" type="url" maxlength="1000" placeholder="https://…" value="${escape(article.imageUrl || '')}"></label>
        <label>Your story<textarea class="editor-copy" name="content" minlength="50" maxlength="100000" required placeholder="Use a blank line between paragraphs.">${escape(article.content || '')}</textarea></label>
        <div class="editor-status" id="word-count">${words} words · about ${words ? Math.max(1, Math.ceil(words / 220)) : 0} min read</div>
        <div class="form-error" id="form-error" role="alert"></div>
        <div class="editor-actions"><button class="button button-outline" type="submit" value="draft">Save draft</button><button class="button button-lime" type="submit" value="${requiresReview ? 'pending_review' : 'published'}">${requiresReview ? 'Submit for review' : 'Publish story'}</button></div>
      </form>`, 'editor-modal');
  }
  async function myStoriesModal() {
    showModal('<p class="eyebrow">YOUR WRITING ROOM</p><h2 id="modal-heading">My stories</h2><div id="my-stories-content" aria-live="polite">Loading your stories…</div><button class="button button-lime" data-action="write">Write a story <span class="ui-icon ui-arrow ui-arrow-ne" aria-hidden="true"></span></button>', 'profile-modal');
    const target = document.getElementById('my-stories-content');
    try {
      const data = await api('/api/my/articles');
      if (!target.isConnected) return;
      state.myArticles = data.items;
      const statusLabels = { pending_review: 'Awaiting review', draft: 'Draft', published: 'Published', archived: 'Archived', removed: 'Removed' };
      target.innerHTML = data.items.length ? `<ul class="my-story-list">${data.items.map(article => `<li><span>${escape(article.title)}</span><span>${escape(statusLabels[article.status] || article.status)}</span>${article.status === 'draft' ? `<button class="button button-outline" data-edit-draft="${escape(article.id)}">Edit draft</button>` : ''}</li>`).join('')}</ul>` : '<p class="modal-copy">You haven’t written any stories yet.</p>';
    } catch (error) { target.textContent = error.message; }
  }
  async function reviewQueueModal() {
    showModal('<h2 id="modal-heading">Review submissions</h2><div id="review-queue-content" aria-live="polite">Loading submissions…</div>', 'profile-modal');
    const target = document.getElementById('review-queue-content');
    try {
      const { items } = await api('/api/admin/story-submissions');
      if (!target.isConnected) return;
      if (!items.length) {
        target.innerHTML = '<p class="modal-copy">No stories are waiting for review.</p>';
        return;
      }
      target.innerHTML = `<ul class="my-story-list">${items.map((article, index) => `<li><span>${escape(article.title)}</span><span>${article.sourceKind === 'ai' ? `AI-assisted · ${escape((article.editorialKind || '').replaceAll('_', ' '))}` : escape(article.author)}</span><button class="button button-outline" data-submission-index="${index}">Review</button></li>`).join('')}</ul>`;
      target.addEventListener('click', event => {
        const button = event.target.closest('[data-submission-index]');
        if (button) reviewSubmission(items[Number(button.dataset.submissionIndex)]);
      });
    } catch (error) { target.textContent = error.message; }
  }
  function reviewSubmission(article) {
    const evidence = article.evidence?.facts;
    const citations = article.evidence?.citations;
    const evidencePanel = Array.isArray(evidence) ? `<details class="review-edit"><summary>Inspect match evidence</summary>
      <ol>${evidence.map((fact) => `<li>${escape(fact)}</li>`).join('')}</ol>
      ${Array.isArray(citations) ? `<p>Evidence by paragraph: ${citations.map((ids) => escape(ids.join(', '))).join(' · ')}</p>` : ''}</details>` : '';
    showModal(`<p class="eyebrow">${escape(article.category)}${article.sourceKind === 'ai' ? ' · AI-assisted' : ''}</p><h2 id="modal-heading">${escape(article.title)}</h2><p class="modal-copy">By ${escape(article.author)}</p>${article.fixtureId ? `<p><a href="/matchday/fixture/${encodeURIComponent(article.fixtureId)}">Open linked fixture</a></p>` : ''}${article.subtitle ? `<p class="modal-copy">${escape(article.subtitle)}</p>` : ''}${article.imageUrl ? `<img class="draft-cover" src="${escape(article.imageUrl)}" alt="${escape(article.imageAlt || article.title)}" loading="lazy">` : ''}<article class="draft-preview">${articleContentHtml(article.content)}</article>
      ${evidencePanel}<form id="review-decision-form" data-article-id="${escape(article.id)}" data-revision="${escape(article.revision)}">
        <details class="form-stack review-edit"><summary>Edit story text</summary>
          <label>Headline<input name="title" minlength="8" maxlength="140" value="${escape(article.title)}"></label>
          <label>Article<textarea class="editor-copy" name="content" minlength="50" maxlength="100000">${escape(article.content)}</textarea></label>
          <button class="button button-outline" type="submit" value="edit">Save edits for review</button>
        </details>
        <div class="form-error" id="form-error" role="alert"></div>
        <div class="editor-actions"><button class="button button-outline" type="button" data-review-queue>Back to submissions</button><button class="button button-outline" type="submit" value="return">Return to draft</button><button class="button button-lime" type="submit" value="publish">Approve &amp; publish</button></div>
      </form>`, 'editor-modal');
  }
  async function mySavedModal() {
    closeModal();
    showModal(`<p class="eyebrow">YOUR READING LIST</p><h2 id="modal-heading">Saved stories.</h2><p class="modal-copy">Stories you’ve saved to come back to.</p><div id="my-saved-content">Loading your stories…</div>`, 'profile-modal');
    try {
      const data = await api('/api/my/saved'); const target = document.getElementById('my-saved-content');
      target.innerHTML = data.items.length ? `<ul class="my-story-list">${data.items.map((article) => `<li><a href="/article/${encodeURIComponent(article.slug)}">${escape(article.title)}</a><span>${escape(article.category)}</span></li>`).join('')}</ul>` : '<p class="modal-copy">Your reading list is empty. Save a story you want to revisit.</p>';
    } catch (error) { const target = document.getElementById('my-saved-content'); if (target) target.textContent = error.message; }
  }
  function ensureArticleNavigation() {
    const header = document.querySelector('.site-header');
    if (!header || !state.articleId) return;
    if (!header.id) header.id = 'site-header';
    const actions = header.querySelector('.header-actions');
    if (!actions) return;
    actions.querySelector('[data-action="write"]')?.classList.add('header-write');
    if (!document.getElementById('menu-toggle')) {
      const button = document.createElement('button');
      button.className = 'menu-toggle';
      button.id = 'menu-toggle';
      button.type = 'button';
      button.setAttribute('aria-label', 'Open menu');
      button.setAttribute('aria-expanded', 'false');
      button.innerHTML = '<span></span><span></span>';
      actions.append(button);
    }
    if (!document.getElementById('mobile-nav')) {
      const nav = document.createElement('nav');
      nav.className = 'mobile-nav';
      nav.id = 'mobile-nav';
      nav.setAttribute('aria-label', 'Mobile navigation');
      nav.hidden = true;
      nav.innerHTML = '<a href="/">Back to the front page</a><a href="/#latest">Latest stories</a><a href="/#transfers">Transfer Wire</a><button data-action="write">Start writing <span class="ui-icon ui-arrow ui-arrow-ne" aria-hidden="true"></span></button><button data-action="account">Sign in / account</button>';
      header.append(nav);
    }
  }
  function readArticle() {
    if (!state.articleId) return;
    const main = document.getElementById('article-main');
    if (!main) return;
    const progress = document.createElement('div'); progress.className = 'reading-progress'; progress.setAttribute('aria-hidden', 'true'); progress.innerHTML = '<span></span>'; document.body.prepend(progress);
    const updateProgress = () => { const scrollable = document.documentElement.scrollHeight - window.innerHeight; progress.firstElementChild.style.transform = `scaleX(${scrollable > 0 ? Math.min(1, Math.max(0, window.scrollY / scrollable)) : 0})`; };
    window.addEventListener('scroll', updateProgress, { passive: true }); window.addEventListener('resize', updateProgress); updateProgress();
    const actions = document.createElement('section');
    actions.className = 'article-actions';
    actions.innerHTML = '<button class="button button-outline" data-article-like><span class="ui-icon ui-heart" aria-hidden="true"></span> <span>Like</span></button><button class="button button-outline" data-article-save><span class="ui-icon ui-plus" aria-hidden="true"></span> <span>Save story</span></button><button class="button button-outline" data-share><span class="ui-icon ui-arrow ui-arrow-ne" aria-hidden="true"></span> <span>Share</span></button>';
    main.append(actions);
    const comments = document.createElement('section');
    comments.className = 'article-comments';
    comments.innerHTML = '<h2>Join the conversation.</h2><div id="comments-list"></div><button class="button button-outline" data-action="account" data-comment-sign-in>Sign in to comment</button><form id="comment-form" class="form-stack" hidden><label for="comment-body">Add a comment</label><textarea id="comment-body" name="body" maxlength="2000" minlength="2" required placeholder="Keep it thoughtful. Keep it about the game."></textarea><button class="button button-lime" type="submit">Post comment <span class="ui-icon ui-arrow ui-arrow-ne" aria-hidden="true"></span></button><div class="form-error" id="form-error" role="alert"></div></form>';
    main.append(comments);
    api(`/api/articles/${encodeURIComponent(state.articleId)}`).then((article) => {
      const target = document.getElementById('comments-list');
      target.innerHTML = article.comments?.length ? article.comments.map((comment) => `<article class="comment"><strong>${escape(comment.author)}</strong><time>${escape(dateLabel(comment.createdAt))}</time><p>${escape(comment.body)}</p></article>`).join('') : '<p class="modal-copy">No comments yet. Start a good conversation.</p>';
      const like = actions.querySelector('[data-article-like]');
      like.innerHTML = `<span class="ui-icon ui-heart" aria-hidden="true"></span> <span>Like · ${article.likeCount || 0}</span>`;
    }).catch(() => {});
  }

  document.addEventListener('click', async (event) => {
    const action = event.target.closest('[data-action]')?.dataset.action;
    const fromMobileMenu = Boolean(event.target.closest('#mobile-nav'));
    if (['write', 'account', 'register'].includes(action)) {
      if (fromMobileMenu) closeMobileMenu();
      if (action === 'write') editorModal(); else accountModal(action === 'register' ? 'register' : 'login');
      if (fromMobileMenu && overlayRoot.querySelector('[role="dialog"]')) modalReturnFocus = document.getElementById('menu-toggle');
    }
    if (action === 'retry') loadArticles();
    if (event.target.closest('#search-open')) { document.getElementById('story-search').focus(); document.getElementById('latest').scrollIntoView({ behavior: 'smooth' }); }
    if (event.target.closest('#theme-toggle')) {
      const root = document.documentElement;
      const light = root.dataset.theme !== 'light';
      if (light) root.dataset.theme = 'light'; else delete root.dataset.theme;
      localStorage.setItem('gg-theme', light ? 'light' : 'dark');
      event.target.closest('button').setAttribute('aria-label', light ? 'Switch to dark theme' : 'Switch to light theme');
    }
    if (event.target.closest('#menu-toggle')) {
      const button = event.target.closest('#menu-toggle'); const nav = document.getElementById('mobile-nav');
      const open = button.getAttribute('aria-expanded') !== 'true'; button.setAttribute('aria-expanded', String(open)); button.setAttribute('aria-label', open ? 'Close menu' : 'Open menu'); nav.hidden = !open;
    }
    if (event.target.closest('[data-close]') || event.target.matches('[data-backdrop]')) closeModal();
    const authMode = event.target.closest('[data-auth-mode]');
    if (authMode) accountModal(authMode.dataset.authMode, document.querySelector('#auth-form [name="email"]')?.value);
    if (event.target.closest('[data-logout]')) { try { await api('/api/logout', { method: 'POST' }); state.user = null; state.myArticles = []; updateAccountButton(); closeModal(); toast('You are signed out.'); } catch (error) { toast(error.message); } }
    if (event.target.closest('[data-my-stories]')) myStoriesModal();
    if (event.target.closest('[data-my-saved]')) mySavedModal();
    if (event.target.closest('[data-review-queue]')) reviewQueueModal();
    const draft = event.target.closest('[data-edit-draft]');
    if (draft) {
      const article = state.myArticles.find(item => item.id === draft.dataset.editDraft && item.status === 'draft');
      if (article) editorModal(article);
    }
    if (event.target.closest('[data-edit-profile]')) editProfileModal();
    if (event.target.closest('[data-save]')) {
      if (!state.user) return accountModal();
      try { const data = await api(`/api/articles/${event.target.closest('[data-save]').dataset.save}/bookmark`, { method: 'POST', body: '{}' }); toast(data.saved ? 'Story saved to your reading list.' : 'Removed from your saved stories.'); }
      catch (error) { toast(error.message); }
    }
    if (event.target.closest('[data-article-like],[data-article-save]')) {
      if (!state.user) return accountModal();
      const isLike = Boolean(event.target.closest('[data-article-like]'));
      try { const data = await api(`/api/articles/${encodeURIComponent(state.articleId)}/${isLike ? 'like' : 'bookmark'}`, { method: 'POST', body: '{}' }); toast(isLike ? (data.liked ? 'You liked this story.' : 'Like removed.') : (data.saved ? 'Story saved.' : 'Removed from saved stories.')); if (isLike) event.target.closest('[data-article-like]').innerHTML = `<span class="ui-icon ui-heart${data.liked ? ' ui-heart-filled' : ''}" aria-hidden="true"></span> <span>Like · ${data.count}</span>`; }
      catch (error) { toast(error.message); }
    }
    if (event.target.closest('[data-share]')) {
      try { if (navigator.share) await navigator.share({ title: document.title, url: location.href }); else { await navigator.clipboard.writeText(location.href); toast('Story link copied.'); } }
      catch (error) { if (error.name !== 'AbortError') toast('Unable to share this story.'); }
    }
  });
  document.addEventListener('submit', async (event) => {
    if (['auth-form', 'account-confirm-form', 'admin-verify-form', 'admin-password-form'].includes(event.target.id)) {
      event.preventDefault();
      const form = event.target;
      const fields = new FormData(form);
      const button = form.querySelector('[type="submit"]');
      const errorRegion = form.querySelector('#auth-error');
      const post = (url, body) => api(url, { method: 'POST', body: JSON.stringify(body) });
      button.disabled = true;
      errorRegion.textContent = '';
      try {
        const email = fields.get('email');
        const password = fields.get('password');
        if (form.id === 'account-confirm-form') {
          await post('/api/account/confirm', { tokenHash: registrationToken });
          registrationToken = null;
          history.replaceState({}, '', '/');
          accountModal('login', '', 'Your email is confirmed. Sign in to use your account.');
        } else if (form.id === 'admin-verify-form') {
          await post('/api/admin/verify', adminEmailLink);
          adminEmailLink = null;
          history.replaceState({}, '', '/admin/access?step=password');
          showAdminPasswordForm();
        } else if (form.id === 'admin-password-form') {
          if (password !== fields.get('confirmation')) throw new Error('The passwords do not match.');
          await post('/api/admin/password', { password });
          state.user = null;
          state.myArticles = [];
          updateAccountButton();
          history.replaceState({}, '', '/');
          accountModal();
          toast('Password saved. Sign in with your email.');
        } else if (form.dataset.mode === 'register') {
          await post('/api/register', { displayName: fields.get('displayName'), email, password });
          accountModal('login', email, 'Check your inbox for a confirmation link, then sign in.');
        } else if (form.dataset.mode === 'resend') {
          await post('/api/account/resend', { email });
          accountModal('login', email, 'If this address still needs confirmation, a new link is on its way.');
        } else if (form.dataset.mode === 'recover') {
          await post('/api/account/recover', { email });
          accountModal('login', email, 'If an account exists for this email, a reset link is on its way.');
        } else {
          const result = await post('/api/login', { email, password });
          state.user = result.user;
          updateAccountButton();
          if (grid) loadArticles();
          showProfileModal();
        }
      } catch (error) {
        errorRegion.textContent = error.message;
        button.disabled = false;
      }
      return;
    }
    if (event.target.id === 'profile-form') {
      event.preventDefault();
      const form = event.target;
      const data = new FormData(form);
      const button = form.querySelector('[type="submit"]');
      const label = button.innerHTML;
      button.disabled = true;
      button.textContent = 'Saving…';
      try { const result = await api('/api/me', { method: 'PUT', body: JSON.stringify({ displayName: data.get('displayName'), bio: data.get('bio'), favouriteClub: data.get('favouriteClub'), avatarUrl: data.get('avatarUrl') }) }); state.user = result.user; updateAccountButton(); showProfileModal(); toast('Profile updated.'); }
      catch (error) { form.querySelector('#form-error').textContent = error.message; button.disabled = false; button.innerHTML = label; }
    }
    if (event.target.id === 'editor-form') {
      event.preventDefault();
      const form = event.target;
      const { articleId } = form.dataset;
      const status = event.submitter?.value || 'draft';
      const buttons = [...form.querySelectorAll('[type="submit"]')];
      buttons.forEach(button => { button.disabled = true; });
      const body = Object.fromEntries(new FormData(form));
      try {
        const url = articleId ? `/api/articles/${encodeURIComponent(articleId)}` : '/api/articles';
        await api(url, { method: articleId ? 'PUT' : 'POST', body: JSON.stringify({ ...body, status }) });
        const messages = { published: 'Your story is published.', pending_review: 'Story submitted for review.', draft: 'Draft saved.' };
        toast(messages[status]);
        if (status === 'published' && grid) loadArticles();
        if (form.isConnected) await myStoriesModal();
      } catch (error) {
        form.querySelector('#form-error').textContent = error.message;
        buttons.forEach(button => { button.disabled = false; });
      }
    }
    if (event.target.id === 'review-decision-form') {
      event.preventDefault();
      const form = event.target;
      const decision = event.submitter?.value;
      if (!decision) return;
      const buttons = [...form.querySelectorAll('button')];
      buttons.forEach(button => { button.disabled = true; });
      try {
        const edits = decision === 'edit' ? Object.fromEntries(new FormData(form)) : {};
        await api(`/api/admin/story-submissions/${encodeURIComponent(form.dataset.articleId)}/decision`, {
          method: 'POST', body: JSON.stringify({ decision, revision: form.dataset.revision, ...edits }),
        });
        toast({ publish: 'Story approved and published.', return: 'Story returned to drafts.', edit: 'Edits saved for review.' }[decision]);
        if (decision === 'publish' && grid) loadArticles();
        if (form.isConnected) await reviewQueueModal();
      } catch (error) {
        form.querySelector('#form-error').textContent = error.message;
        buttons.forEach(button => { button.disabled = false; });
      }
    }
    if (event.target.id === 'comment-form') {
      event.preventDefault(); if (!state.user) return accountModal(); const form = event.target; const field = form.elements.body;
      try { await api(`/api/articles/${encodeURIComponent(state.articleId)}/comments`, { method: 'POST', body: JSON.stringify({ body: field.value }) }); field.value = ''; toast('Comment posted.'); const article = await api(`/api/articles/${encodeURIComponent(state.articleId)}`); document.getElementById('comments-list').innerHTML = article.comments.map((comment) => `<article class="comment"><strong>${escape(comment.author)}</strong><time>${escape(dateLabel(comment.createdAt))}</time><p>${escape(comment.body)}</p></article>`).join(''); }
      catch (error) { form.querySelector('#form-error').textContent = error.message; }
    }
  });
  document.addEventListener('input', (event) => {
    if (event.target.id === 'story-search') { clearTimeout(searchTimer); state.query = event.target.value.trim(); const url = new URL(location.href); if (state.query) url.searchParams.set('q', state.query); else url.searchParams.delete('q'); history.replaceState({}, '', url); searchTimer = setTimeout(() => loadArticles(), 280); }
    if (event.target.closest('#editor-form') && event.target.name === 'content') { const words = event.target.value.trim().split(/\s+/).filter(Boolean).length; document.getElementById('word-count').textContent = `${words} words · about ${Math.max(1, Math.ceil(words / 220))} min read`; }
  });
  document.getElementById('category-filter')?.addEventListener('change', (event) => { state.category = event.target.value; const url = new URL(location.href); if (state.category) url.searchParams.set('category', state.category); else url.searchParams.delete('category'); history.replaceState({}, '', url); loadArticles(); });
  document.getElementById('sort-filter')?.addEventListener('change', (event) => { const url = new URL(location.href); if (event.target.value === 'popular') url.searchParams.set('sort', 'popular'); else url.searchParams.delete('sort'); history.replaceState({}, '', url); loadArticles(); });
  document.getElementById('load-more')?.addEventListener('click', () => { if (state.hasMore) { state.page += 1; loadArticles(true); } });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closeModal();
      const menu = document.getElementById('menu-toggle');
      if (menu) { menu.setAttribute('aria-expanded', 'false'); menu.setAttribute('aria-label', 'Open menu'); document.getElementById('mobile-nav').hidden = true; }
      return;
    }
    if (event.key !== 'Tab') return;
    const dialog = overlayRoot.querySelector('[role="dialog"]');
    if (!dialog) return;
    const focusable = [...dialog.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')].filter((element) => element.getClientRects().length);
    if (!focusable.length) { event.preventDefault(); dialog.focus(); return; }
    const first = focusable[0]; const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    else if (!dialog.contains(document.activeElement)) { event.preventDefault(); first.focus(); }
  });
  if (localStorage.getItem('gg-theme') === 'light') { document.documentElement.dataset.theme = 'light'; document.getElementById('theme-toggle').setAttribute('aria-label', 'Switch to dark theme'); }
  const params = new URLSearchParams(location.search); state.query = params.get('q') || ''; state.category = params.get('category') || '';
  const searchField = document.getElementById('story-search'); if (searchField) searchField.value = state.query;
  const categoryFilter = document.getElementById('category-filter'); if (categoryFilter) categoryFilter.value = state.category;
  const sortFilter = document.getElementById('sort-filter'); if (sortFilter) sortFilter.value = params.get('sort') === 'popular' ? 'popular' : 'latest';
  window.addEventListener('scroll', () => document.getElementById('site-header')?.classList.toggle('scrolled', window.scrollY > 20), { passive: true });
  ensureArticleNavigation();
  readArticle();
  updateAccountButton();
  if (!openRegistrationFlow(params)) openAdminEmailFlow(params);
  loadSession().then(() => { if (grid) loadArticles(); });
  loadTransfers();
})();
