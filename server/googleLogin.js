const { createHash, randomBytes, timingSafeEqual } = require('node:crypto');
const { google } = require('googleapis');
const User = require('./User.js');

const schoolDomain = 'stemariebeaucamps.fr';
const flowValue = /^[A-Za-z0-9_-]{43}$/;
const scopes = [
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
  'openid',
];

function readCookie(header, name) {
  const prefix = name + '=';
  const matches = (header ?? '').split(';').map(cookie => cookie.trim())
    .filter(cookie => cookie.startsWith(prefix));
  return matches.length === 1 ? matches[0].slice(prefix.length) : '';
}

function redirect(res, location, cookie) {
  const headers = { Location: location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };
  if (cookie) headers['Set-Cookie'] = cookie;
  res.writeHead(302, headers);
  res.end();
}

function isSchoolAccount(data) {
  if (data?.verified_email !== true || typeof data.email !== 'string') return false;
  const [localPart, domain, extra] = data.email.toLowerCase().split('@');
  return Boolean(localPart) && !/\s/.test(localPart) && domain === schoolDomain && extra === undefined &&
    (!data.hd || (typeof data.hd === 'string' && data.hd.toLowerCase() === schoolDomain));
}

module.exports = function createGoogleLogin({ address, clientId, clientSecret, isLocal }) {
  const callbackUrl = new URL('connexion/oauth2callback', address).href;
  const cookiePrefix = isLocal ? 'smb-google-' : '__Host-smb-google-';

  function makeClient() {
    return new google.auth.OAuth2({ clientId, clientSecret, redirectUri: callbackUrl });
  }

  function makeCookie(name, value, maxAge) {
    return `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${isLocal ? '' : '; Secure'}`;
  }

  function indexUrl(param, value) {
    const url = new URL('index.html', address);
    url.searchParams.set(param, value);
    return url.href;
  }

  return {
    start(res) {
      const state = randomBytes(32).toString('base64url');
      const verifier = randomBytes(32).toString('base64url');
      const location = makeClient().generateAuthUrl({
        scope: scopes,
        include_granted_scopes: true,
        hd: schoolDomain,
        state,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
      });
      redirect(res, location, makeCookie(cookiePrefix + state, state + '.' + verifier, 300));
    },

    async complete(req, res) {
      const params = new URL(req.url, callbackUrl).searchParams;
      const [state, ...additionalStates] = params.getAll('state');
      const [code, ...additionalCodes] = params.getAll('code');
      const cookieName = additionalStates.length === 0 && flowValue.test(state) ? cookiePrefix + state : null;
      const clearCookie = cookieName ? makeCookie(cookieName, '', 0) : undefined;
      const fail = message => redirect(res, indexUrl('err', message), clearCookie);

      if (params.has('error') || !code || additionalCodes.length !== 0 || !cookieName) {
        return fail('Connexion Google interrompue. Réessaie.');
      }

      const [cookieState, verifier, extra] = readCookie(req.headers.cookie, cookieName).split('.');
      if (!flowValue.test(cookieState) || !flowValue.test(verifier) || extra !== undefined ||
          !timingSafeEqual(Buffer.from(state), Buffer.from(cookieState))) {
        return fail('Connexion Google interrompue. Réessaie.');
      }

      try {
        const client = makeClient();
        const { tokens } = await client.getToken({ code, codeVerifier: verifier });
        client.setCredentials(tokens);
        const { data } = await google.oauth2({ auth: client, version: 'v2' }).userinfo.get();
        if (!isSchoolAccount(data)) {
          return fail('Il faut une adresse email stemariebeaucamps.fr vérifiée');
        }
        const user = await User.createUser(data.email, data.picture);
        const token = await user.createToken();
        return redirect(res, indexUrl('token', token), clearCookie);
      } catch (error) {
        console.error('Connexion Google impossible :', error.code ?? error.name);
        return fail('Erreur de connexion Google');
      }
    },
  };
};
