'use strict';

const validator = require('validator');
const db = require('./db');

const COOKIES = {
  access: 'gg_admin_access',
  refresh: 'gg_admin_refresh',
  password: 'gg_admin_password',
};
const DAY = 24 * 60 * 60 * 1000;
const PASSWORD_SETUP_TTL = 10 * 60 * 1000;
const cookieOptions = { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production' };
const siteCookies = { ...cookieOptions, path: '/' };
const passwordCookie = { ...cookieOptions, path: '/api/admin/password' };

function isConfigured() {
  try {
    const url = new URL(process.env.SUPABASE_URL);
    return url.protocol === 'https:' && Boolean(process.env.SUPABASE_PUBLISHABLE_KEY);
  } catch {
    return false;
  }
}

async function requestAuth(endpoint, { method = 'GET', body, token } = {}) {
  const headers = { apikey: process.env.SUPABASE_PUBLISHABLE_KEY };
  if (body) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  try {
    const response = await fetch(new URL(`/auth/v1/${endpoint}`, process.env.SUPABASE_URL), {
      method, headers, body: body ? JSON.stringify(body) : undefined,
      redirect: 'error', signal: AbortSignal.timeout(8000),
    });
    if (response.ok) return { ok: true, data: response.status === 204 ? null : await response.json() };
    const error = await response.json().catch(() => ({}));
    const gatewayCode = response.headers.get('sb-error-code') || '';
    const rawCode = error.error_code || gatewayCode || error.code;
    const code = typeof rawCode === 'string' && /^[a-z0-9_]{1,80}$/i.test(rawCode) ? rawCode : undefined;
    const rejectedKey = [401, 403].includes(response.status) && (
      /^UNAUTHORIZED_.*API_KEY/i.test(gatewayCode)
      || /^(invalid api key|no api key found in request)\.?$/i.test(error.message || '')
    );
    return { ok: false, status: response.status, code, rejectedKey };
  } catch {
    return { ok: false, status: 503 };
  }
}

function cookieValue(req, name) {
  const cookie = (req.headers.cookie || '').split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  if (!cookie) return '';
  try { return decodeURIComponent(cookie.slice(name.length + 1)); } catch { return ''; }
}

function clearSession(res) {
  res.clearCookie(COOKIES.access, siteCookies);
  res.clearCookie(COOKIES.refresh, siteCookies);
}

function setSession(res, tokens) {
  res.cookie(COOKIES.access, tokens.access_token, { ...siteCookies, maxAge: Number(tokens.expires_in) * 1000 });
  res.cookie(COOKIES.refresh, tokens.refresh_token, { ...siteCookies, maxAge: 30 * DAY });
}

function verifiedClaims(token) {
  // Only called after Supabase has issued or validated the access token.
  try {
    return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
  } catch {
    return null;
  }
}

async function findAdmin(user, token) {
  const providerSessionId = verifiedClaims(token)?.session_id;
  if (!user?.email_confirmed_at || typeof providerSessionId !== 'string' || !validator.isUUID(providerSessionId)) return null;
  const result = await db.query(`
    SELECT p.id, p.username, p.display_name AS "displayName", p.bio,
      p.favourite_club AS "favouriteClub", p.avatar_url AS "avatarUrl", p.role
    FROM public.gazette_admin a
    JOIN public.profiles p ON p.id = a.profile_id
    JOIN auth.sessions s ON s.user_id = a.auth_user_id AND s.id = $2
    WHERE a.auth_user_id = $1 AND p.role = 'admin'
  `, [user.id, providerSessionId]);
  return result.rows[0] || null;
}

function providerError(res, result, fallback) {
  if (result.rejectedKey) {
    return res.status(503).json({ error: 'Supabase rejected the sign-in configuration. Check the Project URL and publishable key in Render.' });
  }
  if (result.status === 429) return res.status(429).json({ error: 'Too many attempts. Please try again later.' });
  if (result.status >= 500) return res.status(503).json({ error: 'The sign-in service is temporarily unavailable.' });
  return res.status(401).json({ error: fallback });
}

function requireAuthConfig(req, res, next) {
  res.set('Cache-Control', 'private, no-store');
  if (!isConfigured()) return res.status(503).json({ error: 'Admin sign-in is not configured yet.' });
  next();
}

async function getSession(req) {
  const access = cookieValue(req, COOKIES.access);
  if (access) {
    const user = await requestAuth('user', { token: access });
    if (user.ok) return { ok: true, user: user.data, access };
    if (user.rejectedKey || ![401, 403].includes(user.status)) return user;
  }
  const refresh = cookieValue(req, COOKIES.refresh);
  if (!refresh) return { ok: false, status: 401 };
  const session = await requestAuth('token?grant_type=refresh_token', {
    method: 'POST', body: { refresh_token: refresh },
  });
  if (!session.ok) return session;
  return { ok: true, user: session.data.user, access: session.data.access_token, tokens: session.data };
}

async function authorize(req, res, next) {
  res.set('Cache-Control', 'private, no-store');
  if (!cookieValue(req, COOKIES.access) && !cookieValue(req, COOKIES.refresh)) {
    return res.status(401).json({ error: 'Sign in to continue.' });
  }
  if (!db.isConnected() || !isConfigured()) return res.status(503).json({ error: 'Admin sign-in is temporarily unavailable.' });
  const session = await getSession(req);
  if (!session.ok) {
    if (!session.rejectedKey && [400, 401, 403].includes(session.status)) clearSession(res);
    return providerError(res, session, 'Please sign in again.');
  }
  const admin = await findAdmin(session.user, session.access);
  if (!admin) {
    clearSession(res);
    return res.status(403).json({ error: 'This account does not have access to the writing room.' });
  }
  if (session.tokens) setSession(res, session.tokens);
  req.authUserId = admin.id;
  req.admin = admin;
  next();
}

async function login(req, res) {
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  const password = String(req.body?.password ?? '');
  if (!validator.isEmail(email) || !password || password.length > 128) {
    return res.status(400).json({ error: 'Enter a valid email address and password.' });
  }
  const result = await requestAuth('token?grant_type=password', { method: 'POST', body: { email, password } });
  if (!result.ok) {
    console.warn('Supabase admin sign-in failed:', result.status, result.rejectedKey ? 'api_key_rejected' : result.code || 'no_error_code');
    const error = result.code === 'email_not_confirmed'
      ? 'Confirm your email using the link in your inbox first.'
      : 'Email or password was not recognized.';
    return providerError(res, result, error);
  }
  const admin = await findAdmin(result.data.user, result.data.access_token);
  if (!admin) return res.status(403).json({ error: 'This account does not have access to the writing room.' });
  setSession(res, result.data);
  const { id, ...profile } = admin;
  return res.json({ user: profile });
}

async function logout(req, res) {
  const session = await getSession(req);
  if (!session.ok && (session.rejectedKey || session.status >= 500 || session.status === 429)) {
    return providerError(res, session, 'Could not sign out. Try again.');
  }
  if (session.ok) {
    const result = await requestAuth('logout?scope=local', { method: 'POST', token: session.access });
    if (!result.ok && (result.rejectedKey || ![401, 403, 404].includes(result.status))) {
      if (session.tokens) setSession(res, session.tokens);
      return providerError(res, result, 'Could not sign out. Try again.');
    }
  }
  clearSession(res);
  return res.status(204).end();
}

async function recover(req, res) {
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  if (!validator.isEmail(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
  const admin = await db.query(`
    SELECT 1 FROM public.gazette_admin a
    JOIN auth.users u ON u.id = a.auth_user_id
    JOIN public.profiles p ON p.id = a.profile_id
    WHERE lower(u.email) = $1 AND u.email_confirmed_at IS NOT NULL AND p.role = 'admin'
  `, [email]);
  if (admin.rowCount) {
    const result = await requestAuth('recover', { method: 'POST', body: { email } });
    if (result.ok) console.info('Supabase accepted the admin password recovery request.');
    else console.error('Supabase password recovery failed:', result.status, result.rejectedKey ? 'api_key_rejected' : result.code || 'no_error_code');
  }
  return res.status(204).end();
}

function startPasswordSetup(res, accessToken, maxAge) {
  res.cookie(COOKIES.password, accessToken, { ...passwordCookie, maxAge: Math.min(maxAge, PASSWORD_SETUP_TTL) });
  return res.status(204).end();
}

async function verifyEmail(req, res) {
  const { tokenHash, accessToken, type } = req.body ?? {};
  if (type === 'recovery' && accessToken && !tokenHash) {
    return verifyRecoveryRedirect(res, accessToken);
  }
  if (typeof tokenHash !== 'string' || !/^[a-zA-Z0-9_-]{16,256}$/.test(tokenHash) || !['invite', 'recovery'].includes(type)) {
    return res.status(400).json({ error: 'This email link is invalid. Ask for a new invitation or password reset.' });
  }
  const result = await requestAuth('verify', { method: 'POST', body: { token_hash: tokenHash, type } });
  if (!result.ok) return providerError(res, result, 'This email link is invalid or expired. Request a new one.');
  const admin = await findAdmin(result.data.user, result.data.access_token);
  if (!admin) return res.status(403).json({ error: 'This email is not linked to the Gazette admin profile.' });
  return startPasswordSetup(res, result.data.access_token, Number(result.data.expires_in) * 1000);
}

async function verifyRecoveryRedirect(res, accessToken) {
  const invalidLink = 'This password reset link is invalid or expired. Request a fresh link.';
  if (typeof accessToken !== 'string' || accessToken.length > 3800 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(accessToken)) {
    return res.status(400).json({ error: invalidLink });
  }
  const user = await requestAuth('user', { token: accessToken });
  if (!user.ok) return providerError(res, user, invalidLink);
  const admin = await findAdmin(user.data, accessToken);
  if (!admin) return res.status(403).json({ error: 'This email is not linked to the Gazette admin profile.' });

  // Supabase may label a dashboard recovery session as OTP. Require fresh
  // email verification and a recovery request consumed before this session.
  const claims = verifiedClaims(accessToken);
  const method = claims?.amr?.[0];
  const now = Date.now();
  const verifiedAt = Number(method?.timestamp) * 1000;
  const maxAge = Math.min(Number(claims?.exp) * 1000, verifiedAt + PASSWORD_SETUP_TTL) - now;
  if (!['recovery', 'otp'].includes(method?.method) || !(maxAge > 0) || verifiedAt > now + 5000) {
    return res.status(401).json({ error: invalidLink });
  }
  const recovery = await db.query(`
    SELECT 1 FROM auth.sessions s
    JOIN auth.users u ON u.id = s.user_id
    WHERE s.id = $1 AND u.id = $2 AND s.created_at >= u.recovery_sent_at
      AND nullif(u.recovery_token, '') IS NULL
  `, [claims.session_id, user.data.id]);
  if (!recovery.rowCount) return res.status(401).json({ error: invalidLink });
  return startPasswordSetup(res, accessToken, maxAge);
}

async function setPassword(req, res) {
  const token = cookieValue(req, COOKIES.password);
  if (!token) return res.status(401).json({ error: 'Open a fresh invitation or password reset link first.' });
  const password = String(req.body?.password ?? '');
  if (password.length < 12 || password.length > 128 || Buffer.byteLength(password, 'utf8') > 72) {
    return res.status(400).json({ error: 'Choose a password with at least 12 characters and no more than 72 bytes.' });
  }
  const user = await requestAuth('user', { token });
  if (!user.ok) return providerError(res, user, 'This password setup session has expired.');
  if (!await findAdmin(user.data, token)) return res.status(403).json({ error: 'This password setup session is no longer active.' });
  const result = await requestAuth('user', { method: 'PUT', body: { password }, token });
  if (!result.ok) {
    if ([400, 422].includes(result.status)) return res.status(400).json({ error: 'Choose a different password that meets the password requirements.' });
    return providerError(res, result, 'This password setup session has expired.');
  }
  const logoutResult = await requestAuth('logout?scope=global', { method: 'POST', token });
  if (!logoutResult.ok && ![401, 403, 404].includes(logoutResult.status)) {
    console.error('Supabase could not end admin sessions after a password change:', logoutResult.status, logoutResult.code || '');
  }
  res.clearCookie(COOKIES.password, passwordCookie);
  clearSession(res);
  return res.status(204).end();
}

module.exports = { isConfigured, requireAuthConfig, authorize, login, logout, recover, verifyEmail, setPassword };
