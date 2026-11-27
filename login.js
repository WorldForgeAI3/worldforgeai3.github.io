const FIREBASE_VERSION = '13.1.0';
// Set this to the public Firebase Web App config already issued for this project.
// Firebase web config values are client identifiers, not private service credentials.
const firebaseConfig = window.WORLDFORGE_FIREBASE_CONFIG || null;
const requestedNext = new URLSearchParams(location.search).get('next');
const nextPath = requestedNext && requestedNext.startsWith('/') && !requestedNext.startsWith('//') ? requestedNext : '/index.html';

const $ = (selector) => document.querySelector(selector);
const statusBox = $('#status');
const panels = ['providerPanel', 'emailPanel', 'registerPanel', 'resetPanel', 'profilePanel', 'accountPanel'].map(id => document.getElementById(id));
const title = $('#panelTitle');
const subtitle = $('#panelSubtitle');
let authApi = null;
let auth = null;
let busy = false;
let reservedGuestUsername = null;

document.querySelectorAll('.provider-logo').forEach(image => {
  const hideMissingLogo = () => { image.style.visibility = 'hidden'; };
  image.addEventListener('error', hideMissingLogo, { once: true });
  if (image.complete && image.naturalWidth === 0) hideMissingLogo();
});

function showPanel(id) {
  panels.forEach(panel => { panel.hidden = panel.id !== id; });
  const headings = {
    providerPanel: ['ENTER YOUR WORLD', 'Choose how you want to continue.'],
    emailPanel: ['WELCOME BACK', 'Sign in with your email and password.'],
    registerPanel: ['CREATE YOUR ACCOUNT', 'Start building your Worldforge identity.'],
    resetPanel: ['RESET PASSWORD', 'We’ll send a password reset link to your email.'],
    profilePanel: ['SET UP YOUR PROFILE', 'Review your account details and choose a username.'],
    accountPanel: ['YOU’RE IN', 'Your Worldforge session is ready.']
  };
  [title.textContent, subtitle.textContent] = headings[id];
  clearStatus();
}
function setStatus(message, kind = 'info') {
  statusBox.textContent = message;
  statusBox.dataset.kind = kind;
  statusBox.hidden = false;
}
function clearStatus() { statusBox.hidden = true; statusBox.textContent = ''; delete statusBox.dataset.kind; }
function setBusy(value) {
  busy = value;
  document.querySelectorAll('button').forEach(button => { button.disabled = value; });
  document.querySelectorAll('.primary-action[type="submit"]').forEach(button => {
    if (value) { button.dataset.label = button.textContent; button.textContent = 'PLEASE WAIT…'; }
    else if (button.dataset.label) { button.textContent = button.dataset.label; delete button.dataset.label; }
  });
}
function setupMessage() {
  return 'Firebase sign-in is not configured yet. Add this project’s Firebase Web App config as window.WORLDFORGE_FIREBASE_CONFIG before using authentication.';
}
function validateConfig() {
  return firebaseConfig && ['apiKey', 'authDomain', 'projectId', 'appId'].every(key => typeof firebaseConfig[key] === 'string' && firebaseConfig[key].trim());
}
async function getFirebase() {
  if (!validateConfig()) throw new Error(setupMessage());
  if (authApi) return authApi;
  const base = `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}`;
  try {
    const [appSdk, authSdk] = await Promise.all([
      import(`${base}/firebase-app.js`),
      import(`${base}/firebase-auth.js`)
    ]);
    const app = appSdk.getApps().length ? appSdk.getApp() : appSdk.initializeApp(firebaseConfig);
    auth = authSdk.getAuth(app);
    authApi = authSdk;
    authSdk.onAuthStateChanged(auth, user => {
      if (busy) return;
      if (user) beginProfileSetup(user);
      else {
        document.cookie = 'wf-studio-session=; Path=/assets; SameSite=Strict; Max-Age=0';
        if ($('#accountPanel').hidden === false) showPanel('providerPanel');
      }
    });
    const redirectResult = await authSdk.getRedirectResult(auth);
    if (redirectResult?.user) beginProfileSetup(redirectResult.user);
    return authApi;
  } catch (error) {
    throw new Error(`Firebase could not be initialized. Check the web app config and internet connection. ${error.message || ''}`.trim());
  }
}
function explainError(error) {
  const code = error?.code || '';
  const known = {
    'auth/email-already-in-use': 'An account already uses this email. Try signing in instead.',
    'auth/invalid-email': 'Enter a valid email address.',
    'auth/weak-password': 'Choose a stronger password with at least 6 characters.',
    'auth/invalid-credential': 'The email or password is incorrect.',
    'auth/user-not-found': 'No account was found for that email.',
    'auth/wrong-password': 'The email or password is incorrect.',
    'auth/popup-blocked': 'Your browser blocked the sign-in popup. Allow popups and try again.',
    'auth/popup-closed-by-user': 'The sign-in popup was closed before finishing.',
    'auth/account-exists-with-different-credential': 'This email already uses another sign-in provider. Sign in with that provider.',
    'auth/unauthorized-domain': 'This website domain is not authorized in Firebase Authentication settings.',
    'auth/operation-not-allowed': 'This sign-in method is not enabled in Firebase Authentication.',
    'auth/admin-restricted-operation': 'This sign-in method is restricted in Firebase. Enable it in Firebase Authentication settings.',
    'auth/unsupported-provider': 'This provider is not available in the current Firebase project.',
    'auth/credential-already-in-use': 'This account credential is already linked to another user.',
    'auth/user-disabled': 'This account has been disabled. Contact the site administrator.',
    'auth/network-request-failed': 'A network error interrupted sign-in. Check your connection and try again.',
    'auth/too-many-requests': 'Too many attempts. Wait a little while, then try again.',
    'auth/invalid-api-key': 'Firebase rejected the project API key. Check the Web App config.',
    'guest-limit': 'Sorry, today’s guest spots are full. You can register an account to continue.',
    'guest-service-unavailable': 'Guest sign-in could not reach the local guest service. Please try again.'
  };
  if (error?.message?.startsWith('Firebase sign-in is not configured')) return error.message;
  return known[code] || error?.message || 'Sign-in could not be completed. Please try again.';
}
async function guestRequest(action, payload = {}) {
  let response;
  try {
    response = await fetch(`/api/guest/${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      cache: 'no-store'
    });
  } catch {
    const error = new Error('Guest service unavailable');
    error.code = 'guest-service-unavailable';
    throw error;
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(result.message || 'Guest request failed');
    error.code = result.code || 'guest-service-unavailable';
    throw error;
  }
  return result;
}
async function runAuth(task, progress = 'Connecting securely…') {
  if (busy) return;
  clearStatus(); setBusy(true); setStatus(progress, 'info');
  try { await task(await getFirebase()); }
  catch (error) { setStatus(explainError(error), 'error'); }
  finally { setBusy(false); }
}
function usernameFromName(name, email) {
  const source = (name || (email || '').split('@')[0] || 'player').toLowerCase();
  return source.replace(/[^a-z0-9_]+/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24) || 'player';
}
function beginProfileSetup(user) {
  const isGuest = user.isAnonymous;
  const assignedGuestUsername = isGuest && !!reservedGuestUsername;
  $('#profileName').textContent = user.displayName || (isGuest ? 'Guest account' : 'Name not provided by this account');
  $('#profileEmail').textContent = user.email || (user.isAnonymous ? 'Guest account · no registered email' : 'Email not provided by this account');
  const usernameInput = $('#profileUsername');
  usernameInput.value = assignedGuestUsername ? reservedGuestUsername : usernameFromName(user.displayName, user.email);
  usernameInput.readOnly = isGuest;
  $('#usernameHelp').textContent = isGuest
    ? 'Your assigned guest username is a number from 1000 to 6000.'
    : 'Choose lowercase letters, numbers, and underscores only.';
  $('#guestUsernameNotice').hidden = !isGuest || assignedGuestUsername;
  $('#guestUsernameNotice').textContent = 'This guest session has no assigned username available. Sign out and start a new guest session to receive one.';
  showPanel('profilePanel');
}
function renderAccount(user, username) {
  showPanel('accountPanel');
  if (nextPath.startsWith('/studio')) { location.replace(nextPath); return; }
  const name = user.displayName || (user.isAnonymous ? 'Guest player' : user.email || 'Worldforge player');
  $('#accountName').textContent = username ? (user.isAnonymous ? username : `@${username}`) : name;
  $('#accountType').textContent = user.isAnonymous ? 'GUEST SESSION · NO REGISTERED EMAIL' : user.email || 'Signed in';
  const avatar = $('#accountAvatar');
  avatar.textContent = name.trim().charAt(0).toUpperCase() || 'W';
  avatar.style.backgroundImage = user.photoURL ? `url("${user.photoURL.replace(/["\\]/g, '')}")` : '';
  avatar.style.color = user.photoURL ? 'transparent' : '';
}

$('#emailEntry').addEventListener('click', () => showPanel('emailPanel'));
$('#registerEntry').addEventListener('click', () => showPanel('registerPanel'));
$('#signInEntry').addEventListener('click', () => showPanel('emailPanel'));
$('#forgotEntry').addEventListener('click', () => { $('#resetEmail').value = $('#signInEmail').value; showPanel('resetPanel'); });
document.querySelectorAll('[data-back]').forEach(button => button.addEventListener('click', () => showPanel('providerPanel')));
document.querySelectorAll('[data-toggle-password]').forEach(button => button.addEventListener('click', () => {
  const input = document.getElementById(button.dataset.togglePassword);
  const reveal = input.type === 'password'; input.type = reveal ? 'text' : 'password';
  button.textContent = reveal ? 'HIDE' : 'SHOW'; button.setAttribute('aria-label', reveal ? 'Hide password' : 'Show password');
}));

$('#signInForm').addEventListener('submit', event => {
  event.preventDefault();
  const email = $('#signInEmail').value.trim(), password = $('#signInPassword').value;
  if (!email || !$('#signInEmail').validity.valid) return setStatus('Enter a valid email address.', 'error');
  if (!password) return setStatus('Enter your password.', 'error');
  runAuth(async sdk => { const result = await sdk.signInWithEmailAndPassword(auth, email, password); beginProfileSetup(result.user); }, 'Signing in…');
});
$('#registerForm').addEventListener('submit', event => {
  event.preventDefault();
  const name = $('#registerName').value.trim(), email = $('#registerEmail').value.trim();
  const password = $('#registerPassword').value, confirm = $('#confirmPassword').value;
  if (!name) return setStatus('Enter your name.', 'error');
  if (!email || !$('#registerEmail').validity.valid) return setStatus('Enter a valid email address.', 'error');
  if (password.length < 6) return setStatus('Choose a password with at least 6 characters.', 'error');
  if (password !== confirm) return setStatus('The passwords do not match.', 'error');
  runAuth(async sdk => {
    const result = await sdk.createUserWithEmailAndPassword(auth, email, password);
    await sdk.updateProfile(result.user, { displayName: name });
    beginProfileSetup(result.user);
  }, 'Creating your account…');
});
$('#resetForm').addEventListener('submit', event => {
  event.preventDefault(); const email = $('#resetEmail').value.trim();
  if (!email || !$('#resetEmail').validity.valid) return setStatus('Enter a valid email address.', 'error');
  runAuth(async sdk => { await sdk.sendPasswordResetEmail(auth, email); setStatus('If an account is registered for this address, a password reset email has been sent.', 'success'); }, 'Sending reset link…');
});
document.querySelectorAll('[data-provider]').forEach(button => button.addEventListener('click', () => {
  const provider = button.dataset.provider;
  runAuth(async sdk => {
    if (provider === 'guest') {
      const reservation = await guestRequest('reserve');
      try {
        const result = await sdk.signInAnonymously(auth);
        const completed = await guestRequest('complete', { token: reservation.token });
        reservedGuestUsername = completed.username;
        beginProfileSetup(result.user);
      } catch (error) {
        if (auth.currentUser?.isAnonymous) await sdk.signOut(auth).catch(() => {});
        await guestRequest('release', { token: reservation.token }).catch(() => {});
        throw error;
      }
      return;
    }
    const providers = {
      google: () => new sdk.GoogleAuthProvider(),
      facebook: () => new sdk.FacebookAuthProvider(),
      github: () => new sdk.GithubAuthProvider(),
      apple: () => new sdk.OAuthProvider('apple.com')
    };
    const authProvider = providers[provider]();
    if (matchMedia('(max-width: 700px)').matches) {
      await sdk.signInWithRedirect(auth, authProvider);
      return;
    }
    try {
      const result = await sdk.signInWithPopup(auth, authProvider);
      beginProfileSetup(result.user);
    } catch (error) {
      if (error.code === 'auth/popup-blocked') {
        await sdk.signInWithRedirect(auth, authProvider);
        return;
      }
      throw error;
    }
  }, provider === 'guest' ? 'Starting a guest session…' : `Connecting with ${provider[0].toUpperCase()}${provider.slice(1)}…`);
}));
$('#signOut').addEventListener('click', () => runAuth(async sdk => { await sdk.signOut(auth); reservedGuestUsername = null; showPanel('providerPanel'); setStatus('You have signed out.', 'success'); }));

$('#profileForm').addEventListener('submit', async event => {
  event.preventDefault();
  const username = $('#profileUsername').value;
  const dob = $('#profileDob').value;
  if (!/^[a-z0-9_]+$/.test(username)) return setStatus('Username can contain only lowercase letters, numbers, and underscores. No spaces or other characters.', 'error');
  if (auth?.currentUser?.isAnonymous && username !== reservedGuestUsername) return setStatus('This guest username is assigned automatically and cannot be changed. Start a new guest session to receive an assigned username.', 'error');
  if (!dob) return setStatus('Enter your date of birth to continue.', 'error');
  const availabilityCheck = window.WORLDFORGE_USERNAME_IS_AVAILABLE;
  if (username !== reservedGuestUsername && typeof availabilityCheck !== 'function') {
    renderAccount(auth.currentUser, username);
    setStatus('Username applied for this session only. Its uniqueness cannot be checked until a shared username store is connected. Nothing has been saved.', 'info');
    return;
  }
  if (username !== reservedGuestUsername) {
    try {
      if (!await availabilityCheck(username)) return setStatus('That username is already taken. Choose another username.', 'error');
    } catch (error) {
      return setStatus(`We could not check username availability. Try again later. ${error.message || ''}`.trim(), 'error');
    }
  }
  // Deliberately do not persist the username or date of birth until the user chooses a storage destination.
  renderAccount(auth.currentUser, username);
  setStatus('Profile checked for this session only. Nothing has been saved.', 'success');
});
$('#profilePanel [data-profile-signout]').addEventListener('click', () => runAuth(async sdk => { await sdk.signOut(auth); reservedGuestUsername = null; showPanel('providerPanel'); }));

if (validateConfig()) getFirebase().catch(error => setStatus(explainError(error), 'error'));
else setStatus('Authentication setup is incomplete. The interface is ready, but Firebase sign-in is waiting for this project’s Firebase Web App config.', 'info');
